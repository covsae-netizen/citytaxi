/**
 * Единый контракт для сервера, клиента и водителя.
 * Импортируется как ESM: сервер — из server/src, браузеры — из /shared/protocol.js
 */

export const ORDER_STATUS = Object.freeze({
  SEARCHING: 'searching',
  ACCEPTED: 'accepted',
  ARRIVED: 'arrived',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});

export const ACTIVE_STATUSES = Object.freeze([
  ORDER_STATUS.SEARCHING,
  ORDER_STATUS.ACCEPTED,
  ORDER_STATUS.ARRIVED,
  ORDER_STATUS.IN_PROGRESS,
]);

/** Разрешённые переходы. Всё, чего нет в таблице, — INVALID_TRANSITION. */
export const TRANSITIONS = Object.freeze({
  searching: ['accepted', 'cancelled'],
  accepted: ['arrived', 'searching', 'cancelled'],
  arrived: ['in_progress', 'searching', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
});

export const EVENTS = Object.freeze({
  // session
  SESSION_HELLO: 'session:hello',
  SESSION_STATE: 'session:state',
  SERVER_ERROR: 'server:error',

  // passenger -> server
  CLIENT_ORDER_CREATE: 'client:order_create',
  CLIENT_ORDER_BOOST: 'client:order_boost',
  CLIENT_ORDER_CANCEL: 'client:order_cancel',
  CLIENT_ORDER_CONTACT: 'client:order_contact',
  CLIENT_CHAT_SEND: 'client:chat_send',
  CLIENT_RATING_SUBMIT: 'client:rating_submit',
  CLIENT_ORDER_RESYNC: 'client:order_resync',
  CLIENT_PING: 'client:ping',

  // driver -> server
  DRIVER_PROFILE_SAVE: 'driver:profile_save',
  DRIVER_STATUS_SET: 'driver:status_set',
  DRIVER_LOCATION: 'driver:location',
  DRIVER_ORDER_ACCEPT: 'driver:order_accept',
  DRIVER_ORDER_HIDE: 'driver:order_hide',
  DRIVER_ARRIVED: 'driver:arrived',
  DRIVER_START_RIDE: 'driver:start_ride',
  DRIVER_COMPLETE_RIDE: 'driver:complete_ride',
  DRIVER_ORDER_CANCEL: 'driver:order_cancel',
  DRIVER_PASSENGER_NO_SHOW: 'driver:passenger_no_show',
  DRIVER_CHAT_SEND: 'driver:chat_send',
  DRIVER_ORDER_RESYNC: 'driver:order_resync',
  DRIVER_FEED_REQUEST: 'driver:feed_request',

  // server -> passenger
  ORDER_CREATED: 'order:created',
  ORDER_STATUS: 'order:status',
  ORDER_SEARCH_STATS: 'order:search_stats',
  ORDER_PRICE_UPDATED: 'order:price_updated',
  ORDER_DRIVER_ASSIGNED: 'order:driver_assigned',
  ORDER_DRIVER_POSITION: 'order:driver_position',
  ORDER_DRIVER_UNSTABLE: 'order:driver_unstable',
  ORDER_DRIVER_CANCELLED: 'order:driver_cancelled',
  ORDER_TIMER: 'order:timer',
  ORDER_COMPLETED: 'order:completed',
  ORDER_CANCELLED: 'order:cancelled',
  CHAT_MESSAGE: 'chat:message',

  // server -> driver
  FEED_SNAPSHOT: 'feed:snapshot',
  FEED_ORDER_NEW: 'feed:order_new',
  FEED_ORDER_UPDATED: 'feed:order_updated',
  FEED_ORDER_REMOVED: 'feed:order_removed',
  FEED_ACCEPTED_BY_OTHER: 'feed:accepted_by_other',
  DRIVER_TAKE_FAILED: 'driver:take_failed',
  DRIVER_STATUS_CHANGED: 'driver:status_changed',
  DRIVER_STATS_UPDATED: 'driver:stats_updated',
  DRIVER_ORDER_ASSIGNED: 'order:assigned',
  DRIVER_ORDER_REQUEUED: 'order:requeued',
  PASSENGER_CANCELLED: 'order:passenger_cancelled',
});

export const ERROR_CODES = Object.freeze({
  BAD_PAYLOAD: 'BAD_PAYLOAD',
  RATE_LIMITED: 'RATE_LIMITED',
  NO_PROFILE: 'NO_PROFILE',
  NOT_ONLINE: 'NOT_ONLINE',
  ALREADY_HAVE_ORDER: 'ALREADY_HAVE_ORDER',
  TAKE_FAILED: 'TAKE_FAILED',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CHAT_MUTED: 'CHAT_MUTED',
  INTERNAL: 'INTERNAL',
});

export const CANCEL_REASONS = Object.freeze({
  passenger: [
    { key: 'changed_plans', label: 'Передумал(а)' },
    { key: 'long_wait', label: 'Долго ищут машину' },
    { key: 'mistake', label: 'Ошибся адресом' },
    { key: 'found_other', label: 'Уехал(а) другим способом' },
    { key: 'driver_asked', label: 'Водитель попросил отменить' },
  ],
  driver: [
    { key: 'car_breakdown', label: 'Поломка' },
    { key: 'traffic', label: 'Не успеваю / пробки' },
    { key: 'wrong_address', label: 'Не нашёл адрес' },
    { key: 'passenger_asked', label: 'Пассажир попросил' },
    { key: 'other', label: 'Другое' },
  ],
  system: [
    { key: 'no_drivers', label: 'Машин не нашлось' },
    { key: 'driver_unreachable', label: 'Водитель пропал со связи' },
    { key: 'search_timeout', label: 'Истекло время поиска' },
  ],
});

export const CHAT_PRESETS = Object.freeze({
  version: 1,
  passenger: [
    { key: 'coming_out', text: 'Выхожу' },
    { key: 'where_are_you', text: 'Где вы стоите?' },
    { key: 'wait_2min', text: 'Подождите 2 минуты' },
    { key: 'i_am_here', text: 'Я у подъезда' },
    { key: 'at_entrance', text: 'Стою у входа' },
  ],
  driver: [
    { key: 'on_my_way', text: 'Уже подъезжаю' },
    { key: 'i_am_here', text: 'Я на месте' },
    { key: 'where_are_you', text: 'Где вы стоите?' },
    { key: 'wait_2min', text: 'Подождите 2 минуты' },
    { key: 'traffic', text: 'Стою в пробке, 5 минут' },
    { key: 'entrance_hint', text: 'Я у подъезда, посмотрите налево' },
  ],
});

export const PRESET_BY_KEY = Object.freeze(
  [...CHAT_PRESETS.passenger, ...CHAT_PRESETS.driver].reduce((acc, p) => {
    acc[p.key] = p.text;
    return acc;
  }, {}),
);

export const REVIEW_TAGS = Object.freeze({
  positive: [
    { key: 'clean_car', label: 'Чисто в салоне' },
    { key: 'polite', label: 'Вежливый' },
    { key: 'fast', label: 'Быстро доехали' },
    { key: 'good_music', label: 'Хорошая музыка' },
    { key: 'helped_luggage', label: 'Помог с багажом' },
  ],
  negative: [
    { key: 'rude', label: 'Грубость' },
    { key: 'dirty', label: 'Грязно' },
    { key: 'late', label: 'Опоздал' },
    { key: 'bad_driving', label: 'Опасное вождение' },
    { key: 'wrong_route', label: 'Повёз не тем маршрутом' },
  ],
});
