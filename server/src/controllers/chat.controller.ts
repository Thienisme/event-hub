import { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../utils/prisma';
import { aiProvider } from '../config/ai';
import { AppError, handleControllerError } from '../utils/errors';
import { parseEventFilters } from '../utils/eventFilters';
import { locationWhere, plain } from '../utils/places';
import { answerKey, recallAnswer, rememberAnswer } from '../utils/assistantCache';
import {
  ABOUT_REPLY, COMPLAINT_REPLY, PRAISE_REPLY, isClearAgain, isRegret, criteriaFilters, criteriaSchema, describeCriteria, describeMissingName, describeNoMatch, faqAnswers, relaxCriteria,
  keywordCriteria, keywordRank, matchEventsByName, priceLabel, quoteDescription, specificKeywords, smallTalkReply, understandByKeywords, understandQuestion, vietnamToday, withoutFilter,
  readFollowUp, type FilterKey, type FocusEvent, type SearchCriteria, type Understanding,
} from '../utils/eventAssistant';

const MAX_RESULTS = 5;
/** Đủ cho quy mô hiện tại; sắp xếp theo giá và độ khớp tên làm trong JS. */
const MAX_SCAN = 200;

const EVENT_SELECT = {
  id: true, description: true, slug: true, title: true, location: true, bannerUrl: true, category: true, startTime: true, endTime: true,
  ticketTypes: { select: { name: true, price: true, totalQuantity: true, availableQuantity: true, saleStart: true, saleEnd: true } },
} as const;

type ChatRow = Prisma.EventGetPayload<{ select: typeof EVENT_SELECT }>;
const publicEvents = (now: Date, past: boolean) => ({ cancelledAt: null, isSandbox: false, endTime: past ? { lt: now } : { gte: now } });
/** Sự kiện đã kết thúc thì gần đây nhất đứng đầu. */
const scan = (where: Prisma.EventWhereInput, now = new Date(), past = false) => prisma.event.findMany({
  where: { ...where, ...publicEvents(now, past) },
  select: EVENT_SELECT,
  orderBy: [{ startTime: past ? 'desc' : 'asc' }, { id: 'asc' }],
  take: MAX_SCAN,
});

const minPriceOf = ({ ticketTypes }: ChatRow) =>
  ticketTypes.length ? Math.min(...ticketTypes.map(ticket => Number(ticket.price))) : null;
const availableOf = ({ ticketTypes }: ChatRow) => ticketTypes.reduce((sum, ticket) => sum + ticket.availableQuantity, 0);
const soldOf = ({ ticketTypes }: ChatRow) => ticketTypes.reduce((sum, ticket) => sum + ticket.totalQuantity - ticket.availableQuantity, 0);

function cards(rows: ChatRow[]) {
  return rows.slice(0, MAX_RESULTS).map(row => {
    const { description, ticketTypes, ...event } = row;
    return { ...event, minPrice: minPriceOf(row), soldOut: ticketTypes.length > 0 && availableOf(row) === 0 };
  });
}

async function searchEvents(criteria: SearchCriteria) {
  const { from, to } = parseEventFilters({ from: criteria.from, to: criteria.to });
  const { minPrice, maxPrice, categories, excludeCategories, keywords, location } = criteria;
  const specific = specificKeywords(criteria);
  const topics: Prisma.EventWhereInput[] = [
    ...(categories.length ? [{ category: { in: categories } }] : []),
    ...keywords.map(keyword => ({ title: { contains: keyword } })),
    ...specific.map(keyword => ({ description: { contains: keyword } })),
  ];
  const found = await scan({
    startTime: from || to ? { gte: from, lte: to } : undefined,
    ticketTypes: minPrice !== null || maxPrice !== null
      ? { some: { price: { gte: minPrice ?? undefined, lte: maxPrice ?? undefined } } } : undefined,
    AND: [
      ...(excludeCategories.length ? [{ category: { notIn: excludeCategories } }] : []),
      ...(topics.length ? [{ OR: topics }] : []),
      ...(location ? [locationWhere(location)] : []),
    ],
  }, new Date(), criteria.past);

  // MySQL so khớp không phân biệt dấu, nên lọc lại những dòng không thật sự nhắc tới từ khoá.
  const events = found.filter(event => !topics.length || categories.includes(event.category) || keywordRank(event, keywords, specific));
  // Cùng hạng thì giữ thứ tự ngày.
  const rank = (event: ChatRow) => criteria.sort === 'available' ? availableOf(event) : criteria.sort === 'popular' ? soldOf(event)
    : criteria.sort === 'cheapest' ? -(minPriceOf(event) ?? Infinity) : keywordRank(event, keywords, specific);
  return events.sort((a, b) => rank(b) - rank(a));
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
  const { message, previous, eventId } = req.body as { message: string; previous: SearchCriteria | null; eventId: string | null };
  let focus: FocusEvent | null = null;
  try {
    const row = eventId && await prisma.event.findFirst({ where: { id: eventId, cancelledAt: null, isSandbox: false }, select: EVENT_SELECT });
    if (row) {
      res.locals.focusRow = row;
      focus = { title: row.title, ended: row.endTime < new Date() };
    }
  } catch (error) {
    return handleControllerError(res, 'askAssistant', error);
  }
  res.locals.focus = focus;
  const clear = isClearAgain(message, previous, focus) ? { kind: 'again' } satisfies Understanding : readFollowUp(message, focus);
  if (clear) {
    res.locals.recalled = clear;
    return next();
  }
  if (aiProvider() === 'gemini') {
    res.locals.answerKey = answerKey(message, previous, undefined, focus);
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
      const understood = await understandQuestion(message, previous, locals.focus);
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
  const understood = understandByKeywords(message, vietnamToday(), previous);
  if (understood.kind === 'other') throw failure;
  return { understood, notice };
}

/** Tìm theo tiêu chí và viết câu trả lời. Không có kết quả thì nói rõ, rồi nới dần từng điều kiện. */
async function answerSearch(asked: SearchCriteria, notice = '') {
  // "Tháng trước có gì": cả khoảng ngày đã qua thì chỉ có thể là sự kiện đã kết thúc.
  const criteria = asked.to && asked.to < vietnamToday() ? { ...asked, past: true } : asked;
  const understood = { criteria, summary: describeCriteria(criteria), filters: criteriaFilters(criteria) };
  const rows = await searchEvents(criteria);
  const total = rows.length;
  const events = cards(rows);
  if (total) {
    const price = events[0].minPrice;
    let count = `Có ${total} sự kiện ${criteria.past ? 'đã kết thúc' : 'phù hợp'}`;
    if (criteria.sort === 'cheapest' && price !== null) {
      const label = price === 0 ? 'miễn phí' : `từ ${priceLabel(price)}`;
      count += total === 1 ? `, vé ${label}. Không có sự kiện nào rẻ hơn` : `, rẻ nhất ${label}`;
    } else if (criteria.sort === 'popular') {
      count += total > 1 ? ', bán chạy nhất đứng đầu' : '';
    } else if (criteria.sort === 'available' && !criteria.past) {
      count += `, nhiều nhất còn ${availableOf(rows[0])} vé`;
    }
    const reply = describeMissingName(criteria, rows) || `${count}.`;
    const more = total > events.length && !reply.endsWith(':') ? ` Đây là ${events.length} sự kiện đầu tiên.` : '';
    return { reply: notice + reply + more, ...understood, events, total };
  }
  const noMatch = describeNoMatch(criteria);
  for (const relaxed of relaxCriteria(criteria)) {
    const found = await searchEvents(relaxed.criteria);
    if (found.length) return { reply: `${notice}${noMatch} ${relaxed.offer}`, ...understood, events: cards(found), total: found.length };
  }
  const advice = understood.summary ? ' Bạn thử bỏ bớt điều kiện, hoặc tìm nơi khác, loại khác nhé.' : '';
  return { reply: `${notice}${noMatch}${advice}`, ...understood, events, total };
}

const zone = { timeZone: 'Asia/Ho_Chi_Minh' };
function localTime(date: Date, weekday = false) {
  const time = date.toLocaleTimeString('vi-VN', { ...zone, hour: '2-digit', minute: '2-digit' });
  const day = date.toLocaleDateString('vi-VN', { ...zone, day: '2-digit', month: '2-digit', year: 'numeric' });
  const label = weekday ? date.toLocaleDateString('vi-VN', { ...zone, weekday: 'long' }).toLowerCase() + ' ' : '';
  return `${time} ${label}${day}`;
}

function eventDetails(event: ChatRow, now: Date) {
  const lines = [`${event.title}: ${localTime(event.startTime, true)}, tại ${event.location}.`];
  const tickets = event.ticketTypes.sort((a, b) => Number(a.price) - Number(b.price));
  if (!tickets.length) lines.push('Chưa mở bán vé.');
  for (const ticket of tickets.slice(0, 8)) {
    const { name, price, saleStart, saleEnd, availableQuantity } = ticket;
    const status = saleStart && saleStart > now ? `mở bán từ ${localTime(saleStart)}`
      : saleEnd && saleEnd < now ? 'đã ngừng bán' : availableQuantity ? `còn ${availableQuantity} vé` : 'hết vé';
    lines.push(`• ${name}: ${Number(price) === 0 ? 'miễn phí' : priceLabel(Number(price))}, ${status}`);
  }
  if (tickets.length > 8) lines.push(`… và ${tickets.length - 8} loại vé khác`);
  return lines.join('\n');
}

/** Chỉ trích lời ban tổ chức, không tự kết luận được hay không. */
function describeDetails({ title, description }: ChatRow, details: string[]) {
  if (!details.length) return '';
  const quotes = quoteDescription(description, details);
  return quotes.length ? `Mô tả của ban tổ chức có nhắc tới việc này:\n${quotes.map(quote => `“${quote}”`).join('\n')}\n\n`
    : `Mình không tìm thấy “${details[0]}” trong mô tả của ${title}, bạn xem kỹ hơn ở trang sự kiện nhé.\n\n`;
}

const endedReply = (event: ChatRow) => ({
  ...NO_EVENTS, reply: `${event.title} đã kết thúc lúc ${localTime(event.endTime, true)}, tại ${event.location}.`, events: cards([event]), total: 1,
});
const oneEventReply = (event: ChatRow, details: string[], now: Date) => describeDetails(event, details) + eventDetails(event, now);

async function answerEvent({ name, categories, details, same }: Extract<Understanding, { kind: 'event' }>, focus?: ChatRow) {
  const now = new Date();
  if (same && focus) {
    return focus.endTime < now ? endedReply(focus)
      : { ...NO_EVENTS, reply: oneEventReply(focus, details, now), events: cards([focus]), total: 1 };
  }
  const upcoming = await scan({}, now);
  let matches = matchEventsByName(name, upcoming);
  let guess = '';
  if (!matches.length) {
    const [ended] = matchEventsByName(name, await scan({}, now, true), { full: true });
    if (ended) return endedReply(ended);
    matches = matchEventsByName(name, upcoming, { typo: true });
    guess = `Không có sự kiện nào tên đúng “${name}”. Có phải bạn hỏi `;
  }
  const total = matches.length;
  if (!total) {
    const missing = `Không có sự kiện sắp tới nào tên “${name}”.`;
    // Tên không có thì gợi ý cùng loại; AI không nêu loại thì đoán từ chính tên ("concert ...").
    const kinds = categories.length ? categories : keywordCriteria(name, vietnamToday())?.categories ?? [];
    const similar = kinds.length ? await answerSearch(criteriaSchema.parse({ categories: kinds })) : null;
    if (similar?.total) return { ...similar, reply: `${missing} Các sự kiện khác thuộc loại ${similar.summary}:` };
    return { ...NO_EVENTS, reply: `${missing} Bạn thử tìm theo loại, nơi hoặc ngày nhé.` };
  }
  const reply = total === 1 ? `${guess && `${guess}sự kiện này?\n`}${oneEventReply(matches[0], details, now)}`
    : guess ? `${guess}một trong các sự kiện này:`
    : `Có ${total} sự kiện tên gần giống “${name}”, bạn xem sự kiện nào:`;
  return { ...NO_EVENTS, reply, events: cards(matches), total };
}

/** Khách tiếc hoặc hỏi bao giờ có lại: tìm lần tổ chức sau của các sự kiện vừa xem, không có thì gợi ý cùng loại. */
async function answerAgain(message: string, previous: SearchCriteria | null, focus?: ChatRow) {
  const regret = isRegret(message) ? 'Tiếc quá! ' : '';
  const lost = focus && focus.endTime < new Date() ? focus : null;
  if (!lost && !previous?.past) return { ...NO_EVENTS, reply: `${regret}Bạn đang nói tới sự kiện nào? Cho mình biết tên, loại hoặc nơi, mình tìm giúp.` };
  const found = lost ? [lost] : await searchEvents(previous!);
  // Khoảng ngày đó không có gì thì khách đã được xem sự kiện vào ngày khác.
  const ended = found.length ? found : await searchEvents({ ...previous!, from: null, to: null });
  const upcoming = await scan({});
  const titles = new Set(ended.map(event => plain(event.title)));
  const again = upcoming.filter((event, index) => titles.has(plain(event.title))
    && upcoming.findIndex(other => plain(other.title) === plain(event.title)) === index);
  if (again.length) {
    const more = again.length > MAX_RESULTS ? ` Đây là ${MAX_RESULTS} sự kiện đầu tiên.` : '';
    return { ...NO_EVENTS, events: cards(again), total: again.length, reply: `${regret}Có ${again.length} sự kiện đã qua sắp mở lại${more ? `.${more}` : ':'}` };
  }
  const kinds = !lost && previous?.categories.length ? previous.categories : ended.slice(0, MAX_RESULTS).map(event => event.category);
  const similar = upcoming.filter(event => kinds.includes(event.category));
  const missing = `${regret}${lost ? lost.title : 'Các sự kiện đó'} chưa có lịch mở lại.`;
  return similar.length
    ? { ...NO_EVENTS, events: cards(similar), total: similar.length, reply: `${missing} Sắp tới có sự kiện cùng loại:` }
    : { ...NO_EVENTS, reply: `${missing} Bạn thử tìm loại khác hoặc nơi khác nhé.` };
}

/** AI đôi khi chỉ ghi tên riêng mà quên loại ("concert Sơn Tùng"): lấy loại từ chính câu hỏi để còn gợi ý sự kiện cùng loại. */
function withCategory(criteria: SearchCriteria, message: string): SearchCriteria {
  const { categories, excludeCategories, keywords, theme } = criteria;
  if (categories.length || excludeCategories.length || !keywords.length || theme) return criteria;
  return { ...criteria, categories: keywordCriteria(message, vietnamToday())?.categories ?? [] };
}

export const askAssistant = async (req: Request, res: Response) => {
  try {
    const { message, previous } = req.body as { message: string; previous: SearchCriteria | null };
    const { understood, notice } = await readQuestion(message, previous, res.locals);
    if (understood.kind === 'event') return res.json(await answerEvent(understood, res.locals.focusRow));
    if (understood.kind === 'help') {
      const answers = faqAnswers(understood.faq);
      return res.json({
        reply: answers.length ? notice.trim()
          : 'Mình chưa có thông tin về việc này. Bạn xem thêm ở trang Câu hỏi thường gặp nhé.',
        answers, ...NO_EVENTS,
      });
    }
    if (understood.kind === 'about') return res.json({ reply: ABOUT_REPLY, ...NO_EVENTS });
    if (understood.kind === 'again') return res.json(await answerAgain(message, previous, res.locals.focusRow));
    if (understood.kind === 'praise') return res.json({ reply: PRAISE_REPLY, ...NO_EVENTS });
    if (understood.kind === 'complaint') return res.json({ reply: COMPLAINT_REPLY, ...NO_EVENTS });
    if (understood.kind === 'other') {
      return res.json({
        reply: 'Câu này mình chưa trả lời được. Mình giúp tìm sự kiện và giải đáp cách dùng EventHub, bạn thử hỏi “triển lãm ở Huế dưới 100k” hoặc “có được hoàn tiền không”.',
        ...NO_EVENTS,
      });
    }
    const answer = await answerSearch(withCategory(understood.criteria, message), notice);
    // Không nhận ra điều kiện nào thì đừng nói là "phù hợp".
    if (understood.unsure && answer.total) answer.reply = `${notice}Mình chưa hiểu hết câu này. Đây là các sự kiện sắp diễn ra:`;
    return res.json(answer);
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
