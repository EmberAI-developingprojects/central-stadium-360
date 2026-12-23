export type ApiOk<T> = { ok: true; data: T };
export type ApiErr = { ok: false; error: string };
export type ApiResponse<T> = ApiOk<T> | ApiErr;

export interface HealthResponse {
  status: "ok";
  service: string;
  uptime: number;
}

/** scanner: rink staff (Касс, checker, LED). sled: hands out sleds, sees only those. */
export type UserRole = "user" | "admin" | "scanner" | "sled";
export type EventStatus =
  | "upcoming"
  | "live"
  | "ended"
  | "archived"
  | "expired";
export type TicketStatus = "pending" | "paid" | "cancelled" | "refunded";
export type TicketType = "live" | "replay";

export type TicketTier = "standard" | "multi3" | "multi5";

export interface TierSpec {
  id: TicketTier;
  price: number;
  maxDevices: number;
  replay: boolean;
}

/**
 * Ice rink: what `hours` cost. A size's price is for the rink's set time
 * (admin "Гулгах хугацаа", e.g. 120 minutes), so 10,000₮ for 120 minutes
 * makes 2 hours 10,000₮ and 3 hours 15,000₮. Rounded to whole tugriks.
 */
export function rinkHoursPrice(price: number, hours: number, durationMinutes: number | null | undefined): number {
  const minutes = durationMinutes && durationMinutes > 0 ? durationMinutes : 60;
  return Math.round((price * hours * 60) / minutes);
}

/**
 * The rink's package (Касс and kiosk): a sled and skating. Each half starts when its own staff
 * scan the ticket. One price for any size.
 */
export const RINK_PACKAGE = {
  name: "Чарга 1 цаг + Конки 2 цаг",
  price: 20_000,
  sled_hours: 1,
  skate_hours: 2,
} as const;

export const TICKET_TIERS: Record<TicketTier, TierSpec> = {
  standard: { id: "standard", price: 9900, maxDevices: 1, replay: false },
  multi3: { id: "multi3", price: 14900, maxDevices: 3, replay: false },
  multi5: { id: "multi5", price: 19900, maxDevices: 5, replay: true },
};

export type EventTierPricing = {
  price_standard?: number | null;
  price_multi3?: number | null;
  price_multi5?: number | null;
};

const TIER_PRICE_FIELD: Record<TicketTier, keyof EventTierPricing> = {
  standard: "price_standard",
  multi3: "price_multi3",
  multi5: "price_multi5",
};

export function tierPriceForEvent(
  tier: TicketTier,
  event: EventTierPricing | null | undefined,
): number {
  const override = event?.[TIER_PRICE_FIELD[tier]];
  return typeof override === "number" && override > 0
    ? override
    : TICKET_TIERS[tier].price;
}

export const TICKET_TIER_ORDER: TicketTier[] = ["standard", "multi3", "multi5"];
export type RecordingStatus = "recording" | "processing" | "ready" | "expired";

export interface DbUser {
  id: string;
  phone: string | null;
  email: string | null;
  full_name: string;
  role: UserRole;
  created_at: string;
  deleted_at: string | null;
}

export interface AdminUserRow extends DbUser {
  banned: boolean;
}

export interface DbEvent {
  id: string;
  title: string;
  description: string | null;
  status: EventStatus;
  start_time: string;
  price: number;
  live_price: number;
  replay_price: number;
  price_standard?: number | null;
  price_multi3?: number | null;
  price_multi5?: number | null;
  live_start_at: string | null;
  live_end_at: string | null;
  replay_available_until: string | null;
  thumbnail_url: string | null;
  image: string | null;
  featured: boolean;
  created_at: string;
  title_en?: string | null;
  description_en?: string | null;
  show_on_web?: boolean;
  show_on_kiosk?: boolean;
}

export type EventInput = {
  title: string;
  description?: string | null;
  status?: EventStatus;
  start_time: string;
  price: number;
  live_price?: number;
  replay_price?: number;
  price_standard?: number | null;
  price_multi3?: number | null;
  price_multi5?: number | null;
  live_start_at?: string | null;
  live_end_at?: string | null;
  replay_available_until?: string | null;
  thumbnail_url?: string | null;
  image?: string | null;
  featured?: boolean;
  title_en?: string | null;
  description_en?: string | null;
  show_on_web?: boolean;
  show_on_kiosk?: boolean;
};

export type EventPatch = Partial<EventInput>;

export type NewsBlockKind = "text" | "image";

export interface NewsBlock {
  type: NewsBlockKind;
  value: string;
}

export interface DbHomeNews {
  id: string;
  label: string;
  title: string;
  body: string;
  image: string | null;
  featured: boolean;
  blocks: NewsBlock[];
  sort_order: number;
  created_at: string;
  label_en?: string | null;
  title_en?: string | null;
  body_en?: string | null;
}

export interface DbHomePartner {
  id: string;
  image: string;
  alt: string;
  href: string;
  sort_order: number;
  created_at: string;
}

export type RoadmapPosition = "top" | "bot";

export interface DbHomeRoadmap {
  id: string;
  year: string;
  title: string;
  position: RoadmapPosition;
  sort_order: number;
  created_at: string;
}

export interface DbHomeService {
  id: string;
  title: string;
  description: string;
  icon_key: string;
  href: string;
  badge: string | null;
  sort_order: number;
  created_at: string;
}

export interface DbHomeHero {
  slot: string;
  image_url: string;
  alt: string;
}

export interface DbHistoryFigure {
  id: string;
  name: string;
  role: string;
  year_start: string;
  year_end: string;
  image: string | null;
  bio: string;
  name_en: string | null;
  role_en: string | null;
  bio_en: string | null;
  sort_order: number;
  created_at: string;
}

export type HomeContentSection =
  | "news"
  | "partners"
  | "roadmap"
  | "services"
  | "hero";

export interface HomeContentResponse {
  news: DbHomeNews[];
  partners: DbHomePartner[];
  roadmap: DbHomeRoadmap[];
  services: DbHomeService[];
  hero: DbHomeHero[];
}

export interface DbChannel {
  id: string;
  event_id: string;
  name: string;
  ivs_channel_arn: string | null;
  ivs_playback_url: string | null;
  position: number;
  created_at: string;
}

export interface DbTicket {
  id: string;
  user_id: string;
  event_id: string;
  status: TicketStatus;
  ticket_type: TicketType;
  tier?: TicketTier;
  max_devices?: number;
  price: number;
  qpay_invoice_id: string | null;
  created_at: string;
  paid_at: string | null;
  refunded_at: string | null;
  access_expires_at: string | null;
  qpay_payment_id?: string | null;
  ebarimt_id?: string | null;
  ebarimt_ddtd?: string | null;
  ebarimt_qr_data?: string | null;
  ebarimt_lottery?: string | null;
  ebarimt_date?: string | null;
  ebarimt_vat?: number | null;
  ebarimt_city_tax?: number | null;
  ebarimt_customer_tin?: string | null;
}

export interface RecordingChapter {
  t: number;
  label: string;
}

export interface DbRecording {
  id: string;
  event_id: string;
  camera_number: number;
  channel_arn: string | null;
  s3_bucket: string | null;
  s3_key_prefix: string | null;
  master_playlist_path: string | null;
  duration_seconds: number | null;
  recording_started_at: string | null;
  recording_ended_at: string | null;
  status: RecordingStatus;
  created_at: string;
  chapters?: RecordingChapter[] | null;
}

export type Recording = DbRecording;

export interface AdminTicketRow extends DbTicket {
  user_email: string | null;
  user_phone: string | null;
  user_full_name: string | null;
  event_title: string | null;
}

export interface AdminTicketStats {
  revenue: number;
  count: number;
  paidCount: number;
  viewerCount: number;
  byEvent: Record<string, number>;
  last30d: { date: string; total: number }[];
}

export interface DbSession {
  id: string;
  ticket_id: string;
  device_id: string;
  started_at: string;
  last_seen_at: string;
}

export interface QPayInvoiceLink {
  name: string;

  description?: string;

  logo?: string;

  link: string;
}

export interface TicketCreateResponse {
  ticket_id: string;
  event_id: string;
  price: number;
  invoice_id: string;
  qr_text: string;
  qr_image: string;
  urls: QPayInvoiceLink[];
  reused?: boolean;
  access_expires_at?: string | null;
}

export interface PaymentStatus {
  invoice_id: string;
  ticket_id: string;
  status: TicketStatus;
  paid_at: string | null;
  paid_amount: number;
}

/** Cash and bank transfer ("Дансаар") are taken only at the rink cashier (Касс), never at the kiosk. */
export type PaymentMethod = "qpay" | "card" | "cash" | "transfer";
/**
 * How the admin groups rink money: a card paid at the Касс (or any overtime by
 * card, always taken by staff) is "pos", the cashier's own terminal; "card" is
 * the kiosk's card reader only.
 */
export type RinkPayKind = PaymentMethod | "pos";
export type VenueTicketStatus =
  | "valid"
  | "used"
  | "void"
  // ice rink sessions (migration 0034)
  | "active"
  | "overdue"
  | "done";

export type EventKind = "event" | "rink";

export interface DbZone {
  id: string;
  event_id: string;
  name_mn: string;
  name_en: string;
  desc_mn: string | null;
  desc_en: string | null;
  price: number;
  capacity: number;
  sold: number;
  color: string | null;
  sort_order: number;
  created_at: string;
}

export type ZoneInput = {
  name_mn: string;
  name_en: string;
  desc_mn?: string | null;
  desc_en?: string | null;
  price: number;
  capacity: number;
  color?: string | null;
  sort_order?: number;
};

export type ZonePatch = Partial<ZoneInput>;

export interface KioskZone extends DbZone {
  available: number;
}

export interface VenueOrderItem {
  zone_id: string;
  zone_name_mn: string;
  zone_name_en: string;
  qty: number;
  unit_price: number;
  /** Rink: hours bought (cashier, or kiosk per line); unit_price is then the size's price × hours. */
  hours?: number;
  /** Rink package: hours of sled before the skating; unit_price is then the package's price. */
  sled_hours?: number;
}

export interface DbVenueOrder {
  id: string;
  event_id: string;
  reference: string;
  status: TicketStatus;
  items: VenueOrderItem[];
  total: number;
  payment_method: PaymentMethod | null;
  /** Rink Касс mixed payment: taken in cash on top of payment_method (POS or QPay). */
  cash_amount?: number;
  qpay_invoice_id: string | null;
  qpay_payment_id?: string | null;
  paid_at: string | null;
  buyer_phone: string | null;
  ebarimt_id: string | null;
  ebarimt_ddtd?: string | null;
  ebarimt_qr_data: string | null;
  ebarimt_lottery: string | null;
  ebarimt_date?: string | null;
  ebarimt_vat?: number | null;
  ebarimt_city_tax?: number | null;
  /** Buying company's TIN on a B2B kiosk sale (migration 0032). */
  ebarimt_customer_tin?: string | null;
  kiosk_id: string | null;
  created_at: string;
}

export interface DbVenueTicket {
  id: string;
  order_id: string;
  zone_id: string;
  code: string;
  status: VenueTicketStatus;
  used_at: string | null;
  created_at: string;
}

export interface KioskEvent {
  id: string;
  title: string;
  description: string | null;
  status: EventStatus;
  start_time: string;
  image: string | null;
  thumbnail_url: string | null;
  zones: KioskZone[];
  kind: EventKind;
  /** Rink only: minutes of skating, counted from the first scan. */
  rink_duration_minutes: number | null;
  /** Rink only: the sled + skating package, sold at its own price for any size. */
  rink_package: { price: number; sled_hours: number; skate_hours: number } | null;
}

export interface KioskOrderItemInput {
  zone_id: string;
  qty: number;
  /** Rink: hours for these tickets; the size's price is then per hour. */
  hours?: number;
  /** Rink: the sled + skating package (its own hours and price; `hours` is ignored). */
  package?: boolean;
}

export interface KioskCreateOrderInput {
  event_id: string;
  items: KioskOrderItemInput[];
  method: PaymentMethod;
  buyer_phone?: string | null;
  kiosk_id?: string | null;
  /**
   * Buying company's TIN for a B2B sale — set when the buyer taps
   * "Байгууллага" at the kiosk. The e-barimt is then issued to the company
   * (COMPANY / B2B_RECEIPT) instead of a citizen.
   */
  customer_tin?: string | null;
}

export interface KioskCreateOrderResponse {
  order_id: string;
  reference: string;
  total: number;
  qr_text?: string;
  qr_image?: string;
  urls?: QPayInvoiceLink[];
}

export interface KioskEbarimt {
  qrData: string;
  lottery: string;
}

export interface KioskTicketOut {
  code: string;
  zone_name_mn: string;
  zone_name_en: string;
  /** Rink only: the day's short number ("007"), printed big and shown on the LED board. */
  number?: string | null;
  /** Rink only: when the skating time ends (it starts at purchase). */
  ends_at?: string | null;
  /** Rink only: the sled + skating package; no end time until it is scanned at the rink. */
  package?: boolean;
}

export interface KioskOrderStatus {
  order_id: string;
  reference: string;
  status: TicketStatus;
  total: number;
  paid_at: string | null;
  tickets: KioskTicketOut[];
}

export interface KioskCardResultInput {
  approved: boolean;
  payment_ref?: string;
}

export interface AdminVenueOrderRow extends DbVenueOrder {
  event_title: string | null;
  ticket_count: number;
}

export interface AdminVenueOrderDetail extends AdminVenueOrderRow {
  tickets: DbVenueTicket[];
}

export interface AdminVenueStats {
  revenue: number;
  orderCount: number;
  paidCount: number;
  ticketCount: number;
}

export type SellThroughScope = "onsale" | "all";

export interface AdminSellThroughZone {
  zone_id: string;
  name_mn: string;
  color: string | null;
  price: number;
  capacity: number;
  sold: number;
  available: number;
  revenue: number;
  pct: number;
}

export interface AdminSellThroughEvent {
  event_id: string;
  title: string;
  status: EventStatus;
  start_time: string;
  capacity: number;
  sold: number;
  revenue: number;
  pct: number;
  zones: AdminSellThroughZone[];
}

export interface AdminSellThroughReport {
  totals: {
    capacity: number;
    sold: number;
    revenue: number;
    events: number;
  };
  events: AdminSellThroughEvent[];
}

export type ReconRange = "today" | "7d" | "all";

export interface AdminReconciliationRow {
  kiosk_id: string | null;
  label: string;
  staff_id: string | null;
  orders: number;
  tickets: number;
  revenue: number;
  qpay: number;
  card: number;
}

export interface AdminReconciliationReport {
  totals: {
    revenue: number;
    orders: number;
    tickets: number;
    byMethod: { qpay: number; card: number };
    voided: number;
  };
  kiosks: AdminReconciliationRow[];
}

export type ScanVerdict =
  | "admitted"
  | "already_used"
  | "voided"
  | "not_found"
  | "wrong_event";

export interface KioskScanInput {
  code: string;
  event_id?: string | null;
}

export interface KioskScanResult {
  verdict: ScanVerdict;
  code: string;
  zone_name_mn: string | null;
  event_title: string | null;
  used_at: string | null;
  admitted: number;
  sold: number;
}

export interface AdminAdmissionZone {
  zone_id: string;
  name_mn: string;
  color: string | null;
  sold: number;
  admitted: number;
  pct: number;
}

export interface AdminAdmissionScan {
  code: string;
  zone_name_mn: string | null;
  event_title: string | null;
  used_at: string;
}

export interface AdminAdmissionEvent {
  event_id: string;
  title: string;
  status: EventStatus;
  start_time: string;
  sold: number;
  admitted: number;
  no_show: number;
  pct: number;
  zones: AdminAdmissionZone[];
}

export interface AdminAdmissionReport {
  events: AdminAdmissionEvent[];
  recent: AdminAdmissionScan[];
}

export interface AdminScannedTicket {
  code: string;
  zone_name_mn: string | null;
  event_id: string | null;
  event_title: string | null;
  kind: EventKind;
  /** When and by whom the ticket was let in (rink: the clock started). */
  used_at: string;
  used_by_name: string | null;
  /** Rink only: when the skates came back and who took them. */
  returned_at: string | null;
  returned_by_name: string | null;
  phone: string | null;
  status: VenueTicketStatus;
  overtime_minutes: number | null;
  overtime_amount: number | null;
  overtime_paid_via: "qpay" | "cash" | "card" | null;
  /** Who took the overtime in cash or by card. */
  settled_by_name: string | null;
}

export interface AdminScannedTicketsPage {
  rows: AdminScannedTicket[];
  total: number;
}

// ---------------------------------------------------------------- ice rink

export type RinkScanVerdict =
  | "started"
  | "just_started"
  | "finished"
  | "overdue"
  | "already_done"
  | "expired"
  | "voided"
  | "not_found"
  | "not_rink";

export interface RinkTicketView {
  code: string;
  /** The day's short number ("007"); null on tickets sold before numbers existed. */
  number: string | null;
  status: VenueTicketStatus;
  size: string;
  event_title: string;
  duration_minutes: number;
  started_at: string | null;
  ends_at: string | null;
  ended_at: string | null;
  /** Whole minutes left (negative once late); null before the first scan. */
  remaining_minutes: number | null;
  overtime_minutes: number | null;
  overtime_amount: number | null;
  overtime_paid_via: "qpay" | "cash" | "card" | null;
  overtime_paid_at: string | null;
  /** The sled + skating package. While 'valid', a scan at the rink starts the skating. */
  package: boolean;
  /** Package: when the sled's hour ends (null until the sled is handed out), and when it came back. */
  sled_ends_at: string | null;
  sled_returned_at: string | null;
}

/** waiting: not taken yet; void: refunded, or not taken on the day it was bought. */
export type RinkSledState = "waiting" | "out" | "returned" | "void";

/** What the sled staff see of a package. */
export interface RinkSledTicket {
  code: string;
  number: string | null;
  phone: string | null;
  minutes: number;
  state: RinkSledState;
  ends_at: string | null;
  returned_at: string | null;
}

export interface RinkSledLive {
  server_time: string;
  out: RinkSledTicket[];
  waiting: RinkSledTicket[];
}

export interface RinkScanResult {
  verdict: RinkScanVerdict;
  code: string;
  ticket: RinkTicketView | null;
}

export interface RinkOvertimeInvoice {
  code: string;
  amount: number;
  qr_text: string;
  urls: QPayInvoiceLink[];
}

export interface RinkBoardRow {
  /** The ticket's day number ("007"). The board never shows a phone. */
  number: string;
  size: string;
  /** warning: ≤5 minutes left; late: past the end and still on the ice. */
  status: "on_time" | "warning" | "late";
  ends_at: string;
  remaining_minutes: number;
}

export interface RinkBoard {
  server_time: string;
  rows: RinkBoardRow[];
}

export interface RinkSizeInput {
  size: string;
  price: number;
  count: number;
}

export interface RinkSize {
  zone_id: string;
  size: string;
  price: number;
  count: number;
  /** Pairs bought and not yet returned. */
  out: number;
  available: number;
}

export interface AdminRink {
  id: string;
  title: string;
  /** Kiosk banner picture, or null for the plain fallback. */
  image: string | null;
  duration_minutes: number;
  overtime_per_minute: number;
  on_sale: boolean;
  sizes: RinkSize[];
  created_at: string;
}

export interface AdminRinkInput {
  title: string;
  /** Left out keeps the picture; an empty string removes it. */
  image?: string;
  duration_minutes: number;
  overtime_per_minute: number;
  on_sale?: boolean;
  sizes: RinkSizeInput[];
}

export interface AdminRinkSession extends RinkTicketView {
  /** Where it was sold. */
  channel: "kiosk" | "cashier";
  phone: string | null;
  /** How the ticket was paid for: kiosk QPay or card; Касс QPay, POS or cash. */
  payment_method: RinkPayKind | null;
  /** Mixed payment: the sale's cash part (0 otherwise); payment_method took the rest. */
  cash_amount: number;
  paid_at: string | null;
  started_by_name: string | null;
  ended_by_name: string | null;
  settled_by_name: string | null;
}

/** Why a ticket cannot be refunded. */
export type RinkRefundBlock = "refunded" | "time_over" | "returned" | "void" | "sled_used";

/** Касс: today's ticket looked up by its number, to refund it. */
export interface RinkRefundTicket {
  ticket: RinkTicketView;
  phone: string | null;
  channel: "kiosk" | "cashier";
  payment_method: RinkPayKind | null;
  /** What the customer gets back: the ticket's own price. */
  amount: number;
  /** Mixed payment: the part of `amount` that was paid in cash (0 otherwise). */
  cash_part: number;
  paid_at: string | null;
  /** Null: it can be refunded. */
  blocked: RinkRefundBlock | null;
  refunded_at: string | null;
}

export interface AdminRinkRefund extends AdminRinkSession {
  refund_amount: number;
  refunded_at: string;
  refunded_by_name: string | null;
}

export interface AdminRinkLive {
  server_time: string;
  /** The day (YYYY-MM-DD, Ulaanbaatar) the money and the finished list are for. */
  day: string;
  active: AdminRinkSession[];
  overdue: AdminRinkSession[];
  /** Paid today but the time never started (sold before time began at purchase). */
  waiting: AdminRinkSession[];
  /** Sessions finished on `day`, newest first. */
  done_today: AdminRinkSession[];
  /** Tickets refunded on `day`, newest first; the money below leaves them out. */
  refunded: AdminRinkRefund[];
  totals: {
    sold_today: number;
    /** Today's ticket sales by payment (kiosk and cashier): tickets and money taken. */
    sales: Record<RinkPayKind, { count: number; amount: number }>;
    on_ice: number;
    overdue: number;
    overtime_paid_qpay: number;
    overtime_paid_cash: number;
    /** Overtime by card: always the Касс's POS terminal. */
    overtime_paid_pos: number;
    refunds: { count: number; amount: number };
  };
}

/** One sold rink ticket, for the admin's Excel download. */
export interface AdminRinkExportRow {
  /** The day it was sold (YYYY-MM-DD, Ulaanbaatar). */
  sale_day: string;
  paid_at: string | null;
  /** The ticket's QR code. */
  code: string;
  day_no: number | null;
  channel: "kiosk" | "cashier";
  /** Sold as the sled + skating package. */
  package: boolean;
  size: string;
  hours: number | null;
  price: number;
  payment_method: RinkPayKind;
  /** Mixed payment: this ticket's share of the cash part (0 otherwise); the rest by payment_method. */
  cash_part: number;
  sold_by_name: string | null;
  status: VenueTicketStatus;
  started_at: string | null;
  ended_at: string | null;
  ended_by_name: string | null;
  overtime_minutes: number | null;
  overtime_amount: number | null;
  overtime_paid_via: RinkPayKind | null;
  overtime_paid_at: string | null;
  settled_by_name: string | null;
}

/** A refunded rink ticket: listed apart in the Excel, in none of its totals. */
export interface AdminRinkExportRefund {
  /** The day it was refunded, which is the day it was sold (YYYY-MM-DD, Ulaanbaatar). */
  day: string;
  paid_at: string | null;
  refunded_at: string;
  code: string;
  day_no: number | null;
  channel: "kiosk" | "cashier";
  /** Sold as the sled + skating package. */
  package: boolean;
  size: string;
  hours: number | null;
  amount: number;
  payment_method: RinkPayKind;
  /** Mixed payment: the part given back in cash (0 otherwise). */
  cash_part: number;
  refunded_by_name: string | null;
}

export interface AdminRinkExport {
  from: string;
  to: string;
  rows: AdminRinkExportRow[];
  refunds: AdminRinkExportRefund[];
}

// ---------------------------------------------------------------- rink cashier

export interface RinkCashierSize {
  zone_id: string;
  size: string;
  /** Price of one hour in this size. */
  price: number;
  /** Pairs on the shelf right now. */
  available: number;
}

export interface RinkCashierInfo {
  /** The rink on sale; null when there is none. */
  rink: { id: string; title: string; overtime_per_minute: number; duration_minutes: number } | null;
  sizes: RinkCashierSize[];
  /** Hours the cashier may sell in one go. */
  /** Fewest hours the cashier sells. */
  min_hours: number;
  max_hours: number;
  /** The sled + skating package on sale. */
  package: { name: string; price: number; sled_hours: number; skate_hours: number };
}

export interface RinkCashierSaleInput {
  phone: string;
  zone_id: string;
  hours: number;
  /** The sled + skating package: its own price and hours, `hours` is ignored. */
  package?: boolean;
  /** Pairs of this size and time in one sale (1 when left out). */
  qty?: number;
  method: PaymentMethod;
  /**
   * Mixed payment: this much taken in cash, the rest by `method` (card = POS,
   * or QPay, billed for the rest only). 0 < cash_amount < total.
   */
  cash_amount?: number;
}

/** The e-barimt QPay issued for a cashier sale; it covers what QPay took. */
export interface RinkSaleEbarimt {
  /** ДДТД. */
  ddtd: string;
  qr_data: string;
  /** Empty when there is none. */
  lottery: string;
  date: string | null;
  vat: number;
  city_tax: number;
}

/** One cashier sale, as the Касс page follows it from QR to the printed-style slip. */
export interface RinkCashierSale {
  order_id: string;
  status: TicketStatus;
  method: PaymentMethod;
  /** The whole price. */
  amount: number;
  /** Mixed payment: the part taken in cash (0 otherwise); `method` took the rest. */
  cash_amount: number;
  size: string;
  hours: number;
  /** The sled + skating package. */
  package: boolean;
  /** QPay only, while waiting. */
  qr_text: string | null;
  urls: QPayInvoiceLink[];
  paid_at: string | null;
  /** Pairs sold together, all of one size and time. */
  qty: number;
  /** Once paid: the first skater's ticket, its number and end time. */
  ticket: RinkTicketView | null;
  /** Once paid: every ticket of the sale, by number. */
  tickets: RinkTicketView[];
  /** QPay only, once paid: null until QPay has issued it. */
  ebarimt: RinkSaleEbarimt | null;
  phone_masked: string | null;
}

export interface RinkCashierLive {
  server_time: string;
  /** On the ice or late (and today's never-started ones), by number, with the phone to call a late skater. */
  tickets: (RinkTicketView & { phone: string | null })[];
}
