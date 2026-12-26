import { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../utils/prisma';
import { aiProvider } from '../config/ai';
import { AppError, handleControllerError } from '../utils/errors';
import { parseEventFilters } from '../utils/eventFilters';
import { answerKey, recallAnswer, rememberAnswer } from '../utils/assistantCache';
import {
  describeCriteria, faqAnswers, locationNames, relaxCriteria, understandByKeywords, understandQuestion,
  type SearchCriteria, type Understanding,
} from '../utils/eventAssistant';

const MAX_RESULTS = 5;
/** Đủ cho quy mô hiện tại; sắp xếp theo giá và độ khớp tên làm trong JS. */
const MAX_SCAN = 200;

const EVENT_SELECT = {
  id: true, slug: true, title: true, location: true, bannerUrl: true, category: true, startTime: true, endTime: true,
  ticketTypes: { select: { price: true, availableQuantity: true } },
} as const;

const minPriceOf = (event: { ticketTypes: { price: Prisma.Decimal }[] }) =>
  event.ticketTypes.length ? Math.min(...event.ticketTypes.map(ticket => Number(ticket.price))) : null;

async function searchEvents(criteria: SearchCriteria) {
  const { from, to } = parseEventFilters({ from: criteria.from, to: criteria.to });
  const { minPrice, maxPrice, categories, keywords, location } = criteria;
  const topics: Prisma.EventWhereInput[] = [
    ...(categories.length ? [{ category: { in: categories } }] : []),
    ...keywords.map(keyword => ({ title: { contains: keyword } })),
  ];
  const events = await prisma.event.findMany({
    where: {
      // Cùng điều kiện hiển thị công khai với getEvents.
      cancelledAt: null,
      isSandbox: false,
      endTime: { gte: new Date() },
      startTime: from || to ? { gte: from, lte: to } : undefined,
      ticketTypes: minPrice !== null || maxPrice !== null
        ? { some: { price: { gte: minPrice ?? undefined, lte: maxPrice ?? undefined } } } : undefined,
      AND: [
        ...(topics.length ? [{ OR: topics }] : []),
        ...(location ? [{ OR: locationNames(location).map(name => ({ location: { contains: name } })) }] : []),
      ],
    },
    select: EVENT_SELECT,
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
    take: MAX_SCAN,
  });

  const titleHits = (title: string) =>
    keywords.filter(keyword => title.toLocaleLowerCase('vi').includes(keyword.toLocaleLowerCase('vi'))).length;
  // sort() giữ thứ tự cũ khi bằng nhau, nên cùng hạng thì vẫn xếp theo ngày.
  events.sort(criteria.sort === 'cheapest'
    ? (a, b) => (minPriceOf(a) ?? Infinity) - (minPriceOf(b) ?? Infinity) || 0
    : (a, b) => titleHits(b.title) - titleHits(a.title));

  return {
    total: events.length,
    events: events.slice(0, MAX_RESULTS).map(({ ticketTypes, ...event }) => ({
      ...event,
      minPrice: minPriceOf({ ticketTypes }),
      soldOut: ticketTypes.length > 0 && ticketTypes.every(ticket => ticket.availableQuantity === 0),
    })),
  };
}

export const getChatStatus = (_req: Request, res: Response) => {
  const provider = aiProvider();
  return res.json({ enabled: provider !== 'off', mock: provider === 'mock' });
};

/** Đứng trước hạn mức AI: câu đã có người hỏi hôm nay thì không tốn lượt. */
export const recallSameQuestion = async (req: Request, res: Response, next: NextFunction) => {
  if (aiProvider() === 'gemini') {
    res.locals.answerKey = answerKey(req.body.message, req.body.previous);
    res.locals.recalled = await recallAnswer(res.locals.answerKey);
  }
  next();
};

const AI_BUSY = 'Trợ lý AI đang bận hoặc đã hết lượt hôm nay';

/** Hiểu câu hỏi bằng kết quả đã nhớ, rồi AI, cuối cùng là từ khoá khi không dùng được AI. */
async function readQuestion(message: string, previous: SearchCriteria | null, locals: Response['locals']) {
  if (locals.recalled) return { understood: locals.recalled as Understanding, notice: '' };
  let failure = new AppError(
    `${AI_BUSY}, giờ chỉ hiểu câu đơn giản như “lễ hội ở Huế dưới 200k”.`, 503, { code: 'ASSISTANT_UNAVAILABLE' });
  let notice = `${AI_BUSY}, nên mình chỉ tìm theo từ khoá. `;
  if (!locals.aiExhausted) {
    try {
      const understood = await understandQuestion(message, previous);
      if (locals.answerKey) await rememberAnswer(locals.answerKey, understood);
      return { understood, notice: '' };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      // Bị bộ lọc của Google chặn là do câu hỏi, không phải hết lượt.
      if (error.details.code === 'ASSISTANT_REJECTED') {
        failure = error;
        notice = 'Trợ lý AI không xử lý được câu này, nên mình chỉ tìm theo từ khoá. ';
      }
    }
  }
  const understood = understandByKeywords(message);
  if (understood.kind === 'other') throw failure;
  return { understood, notice };
}

export const askAssistant = async (req: Request, res: Response) => {
  try {
    const { message, previous } = req.body as { message: string; previous: SearchCriteria | null };
    const { understood, notice } = await readQuestion(message, previous, res.locals);
    const noEvents = { criteria: null, summary: '', events: [], total: 0 };
    if (understood.kind === 'help') {
      const answers = faqAnswers(understood.faq);
      return res.json({
        reply: answers.length ? notice.trim()
          : 'Mình chưa có thông tin về việc này. Bạn xem thêm ở trang Câu hỏi thường gặp nhé.',
        answers, ...noEvents,
      });
    }
    if (understood.kind === 'other') {
      return res.json({
        reply: 'Mình chỉ giúp tìm sự kiện và giải đáp cách dùng EventHub. Bạn thử hỏi “triển lãm ở Huế dưới 100k” hoặc “có được hoàn tiền không”.',
        ...noEvents,
      });
    }
    const { criteria } = understood;

    const exact = await searchEvents(criteria);
    if (exact.total > 0) {
      return res.json({
        reply: notice + (exact.total > exact.events.length
          ? `Có ${exact.total} sự kiện phù hợp, đây là ${exact.events.length} sự kiện đầu tiên.`
          : `Có ${exact.total} sự kiện phù hợp.`),
        criteria, summary: describeCriteria(criteria), ...exact,
      });
    }

    // Không có kết quả: nới dần và nói rõ đã bỏ điều kiện nào.
    for (const relaxed of relaxCriteria(criteria)) {
      const found = await searchEvents(relaxed.criteria);
      if (found.total > 0) {
        return res.json({
          reply: `${notice}Chưa có sự kiện nào khớp hết yêu cầu. Bỏ điều kiện ${relaxed.dropped} thì có:`,
          criteria, summary: describeCriteria(criteria), ...found,
        });
      }
    }
    return res.json({
      reply: `${notice}Chưa có sự kiện nào phù hợp. Bạn thử nơi khác hoặc loại sự kiện khác nhé.`,
      criteria, summary: describeCriteria(criteria), ...exact,
    });
  } catch (error) {
    return handleControllerError(res, 'askAssistant', error);
  }
};

/** Chặn trước rate limiter để trợ lý đang tắt không tiêu lượt của khách. */
export const requireAssistant = (_req: Request, res: Response, next: () => void) => {
  if (aiProvider() !== 'off') { next(); return; }
  handleControllerError(res, 'askAssistant', new AppError('Trợ lý hiện chưa được bật.', 503, { code: 'ASSISTANT_UNAVAILABLE' }));
};
