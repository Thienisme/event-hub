import { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../utils/prisma';
import { aiProvider } from '../config/ai';
import { AppError, handleControllerError } from '../utils/errors';
import { parseEventFilters } from '../utils/eventFilters';
import { answerKey, recallAnswer, rememberAnswer } from '../utils/assistantCache';
import {
  criteriaFilters, describeCriteria, describeMissingName, describeNoMatch, faqAnswers, locationNames, relaxCriteria,
  smallTalkReply, understandByKeywords, understandQuestion, withoutFilter,
  type FilterKey, type SearchCriteria, type Understanding,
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
    missingName: describeMissingName(criteria, events.map(event => event.title)),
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

const NO_EVENTS = { criteria: null, summary: '', filters: [], events: [], total: 0 };

/** Đứng trước hạn mức AI: câu chào và câu đã có người hỏi hôm nay thì không tốn lượt. */
export const recallSameQuestion = async (req: Request, res: Response, next: NextFunction) => {
  const smallTalk = smallTalkReply(req.body.message);
  if (smallTalk) return res.json({ reply: smallTalk, ...NO_EVENTS });
  if (aiProvider() === 'gemini') {
    res.locals.answerKey = answerKey(req.body.message, req.body.previous);
    res.locals.recalled = await recallAnswer(res.locals.answerKey);
  }
  return next();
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

/** Tìm theo tiêu chí và viết câu trả lời. Không có kết quả thì nói rõ, rồi nới dần từng điều kiện. */
async function answerSearch(criteria: SearchCriteria, notice = '') {
  const understood = { criteria, summary: describeCriteria(criteria), filters: criteriaFilters(criteria) };
  const { missingName, ...exact } = await searchEvents(criteria);
  if (exact.total > 0) {
    const count = exact.total > exact.events.length
      ? `Có ${exact.total} sự kiện phù hợp, đây là ${exact.events.length} sự kiện đầu tiên.`
      : `Có ${exact.total} sự kiện phù hợp.`;
    return { reply: notice + (missingName || count), ...understood, ...exact };
  }
  const noMatch = describeNoMatch(criteria);
  for (const relaxed of relaxCriteria(criteria)) {
    const { missingName: _, ...found } = await searchEvents(relaxed.criteria);
    if (found.total > 0) return { reply: `${notice}${noMatch} ${relaxed.offer}`, ...understood, ...found };
  }
  const advice = understood.summary ? ' Bạn thử bỏ bớt điều kiện, hoặc tìm nơi khác, loại khác nhé.' : '';
  return { reply: `${notice}${noMatch}${advice}`, ...understood, ...exact };
}

export const askAssistant = async (req: Request, res: Response) => {
  try {
    const { message, previous } = req.body as { message: string; previous: SearchCriteria | null };
    const { understood, notice } = await readQuestion(message, previous, res.locals);
    if (understood.kind === 'help') {
      const answers = faqAnswers(understood.faq);
      return res.json({
        reply: answers.length ? notice.trim()
          : 'Mình chưa có thông tin về việc này. Bạn xem thêm ở trang Câu hỏi thường gặp nhé.',
        answers, ...NO_EVENTS,
      });
    }
    if (understood.kind === 'other') {
      return res.json({
        reply: 'Mình chỉ giúp tìm sự kiện và giải đáp cách dùng EventHub. Bạn thử hỏi “triển lãm ở Huế dưới 100k” hoặc “có được hoàn tiền không”.',
        ...NO_EVENTS,
      });
    }
    return res.json(await answerSearch(understood.criteria, notice));
  } catch (error) {
    return handleControllerError(res, 'askAssistant', error);
  }
};

/** Bỏ một điều kiện đang lọc rồi tìm lại. Đã có sẵn tiêu chí nên không gọi AI. */
export const removeFilter = async (req: Request, res: Response) => {
  try {
    const { criteria, remove } = req.body as { criteria: SearchCriteria; remove: FilterKey };
    return res.json(await answerSearch(withoutFilter(criteria, remove)));
  } catch (error) {
    return handleControllerError(res, 'removeFilter', error);
  }
};

/** Chặn trước rate limiter để trợ lý đang tắt không tiêu lượt của khách. */
export const requireAssistant = (_req: Request, res: Response, next: () => void) => {
  if (aiProvider() !== 'off') { next(); return; }
  handleControllerError(res, 'askAssistant', new AppError('Trợ lý hiện chưa được bật.', 503, { code: 'ASSISTANT_UNAVAILABLE' }));
};
