import type {
  AdminAdmissionReport,
  AdminReconciliationReport,
  AdminScannedTicketsPage,
  AdminSellThroughReport,
  AdminTicketRow,
  AdminTicketStats,
  AdminUserRow,
  AdminVenueOrderDetail,
  AdminVenueOrderRow,
  AdminVenueStats,
  ReconRange,
  SellThroughScope,
  DbEvent,
  DbHomeHero,
  DbHomeNews,
  DbHomePartner,
  DbHomeRoadmap,
  DbHomeService,
  DbHistoryFigure,
  DbRecording,
  DbTicket,
  DbZone,
  EventInput,
  EventPatch,
  EventStatus,
  KioskCreateOrderResponse,
  KioskEvent,
  KioskOrderItemInput,
  KioskOrderStatus,
  KioskScanResult,
  PaymentMethod,
  ZoneInput,
  ZonePatch,
  HomeContentResponse,
  HomeContentSection,
  PaymentStatus,
  TicketCreateResponse,
  TicketStatus,
  UserRole,
  AdminRink,
  AdminRinkInput,
  AdminRinkExport,
  AdminRinkLive,
  RinkBoard,
  RinkOvertimeInvoice,
  RinkCashierInfo,
  RinkCashierLive,
  RinkCashierSale,
  RinkRefundTicket,
  RinkCashierSaleInput,
  RinkScanResult,
  RinkSledLive,
  RinkSledTicket,
  RinkTicketView,
} from "@cs360/shared";
import { getAccessToken, getStoredSession, refreshSession } from "./session";

const BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status: number; details?: unknown };

async function authHeader(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * fetch with the bearer token; if the server says 401 while we hold a
 * session (e.g. the token expired in a sleeping tab), refresh once and retry.
 */
async function authedFetch(
  url: string,
  init: RequestInit & { headers?: Record<string, string> },
): Promise<Response> {
  const send = async () =>
    fetch(url, { ...init, headers: { ...init.headers, ...(await authHeader()) } });
  const res = await send();
  if (res.status !== 401 || !getStoredSession()) return res;
  const refreshed = await refreshSession();
  return refreshed ? send() : res;
}

async function request<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  const url = `${BASE_URL}${path}`;
  let res: Response;
  try {
    res = await authedFetch(url, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    return {
      ok: false,
      error: "network_error",
      status: 0,
      details: (err as Error).message,
    };
  }
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {}
  if (!res.ok || json.ok === false) {
    return {
      ok: false,
      error: (json.error as string) ?? `http_${res.status}`,
      status: res.status,
      details: json,
    };
  }
  return { ok: true, data: (json.data as T) ?? (undefined as unknown as T) };
}

export type AuthSessionPayload = {
  session: {
    access_token: string;
    refresh_token: string;
    expires_at: number | null;
    expires_in: number | null;
  };
  user: {
    id: string;
    phone: string | null;
    email?: string | null;
    role: UserRole;
  };
};

export type MeResponse = {
  id: string;
  phone: string | null;
  email: string | null;
  full_name: string;
  role: UserRole;
  created_at: string | null;
  phone_confirmed_at: string | null;
  email_confirmed_at: string | null;
  bio: string;
  avatar: string | null;
  /** Contact phone the user typed on their profile, if any. */
  metadata_phone: string | null;
};

export type ProfilePatch = {
  full_name?: string;
  bio?: string;
  avatar?: string | null;
  phone?: string;
};

export type WatchCam = {
  id: string;
  label: string;
  sub: string;
  type: "normal" | "360";
  hlsUrl: string | null;
};

export type ArchivedEvent = {
  id: string;
  name: string;
  date: string;
  thumbnail_url: string | null;
  replay_price: number;
  recording_count: number;
};

export type VODEventDetail = {
  id: string;
  name: string;
  date: string;
  description: string | null;
  thumbnail_url: string | null;
  replay_price: number;
  status: EventStatus;
  has_access: boolean;
  recordings: DbRecording[];
  recordings_pending?: boolean;
};

export type SignedRecordingUrl = {
  url: string;
  expires_at: string;
};

export const api = {
  // The sled desk (role sled, rink staff, or admin): only the package's sleds.
  sled: {
    live: () => request<RinkSledLive>("GET", "/api/scanner/sled/live"),
    ticket: (code: string) =>
      request<RinkSledTicket>("GET", `/api/scanner/sled/tickets/${encodeURIComponent(code)}`),
    /** The sled is handed over: its hour starts. */
    give: (code: string) =>
      request<RinkSledTicket>("POST", `/api/scanner/sled/tickets/${encodeURIComponent(code)}/give`),
    takeBack: (code: string) =>
      request<RinkSledTicket>("POST", `/api/scanner/sled/tickets/${encodeURIComponent(code)}/return`),
  },
  // Rink staff (role scanner, or admin).
  scanner: {
    scan: (code: string) =>
      request<RinkScanResult>("POST", "/api/scanner/scan", { code }),
    ticket: (code: string) =>
      request<RinkTicketView>("GET", `/api/scanner/tickets/${encodeURIComponent(code)}`),
    overtimeQPay: (code: string) =>
      request<RinkOvertimeInvoice>(
        "POST",
        `/api/scanner/tickets/${encodeURIComponent(code)}/overtime/qpay`,
      ),
    overtimeStatus: (code: string) =>
      request<RinkTicketView>(
        "GET",
        `/api/scanner/tickets/${encodeURIComponent(code)}/overtime/status`,
      ),
    overtimeQPayCancel: (code: string) =>
      request<RinkTicketView>(
        "POST",
        `/api/scanner/tickets/${encodeURIComponent(code)}/overtime/qpay/cancel`,
      ),
    overtimeCash: (code: string) =>
      request<RinkTicketView>(
        "POST",
        `/api/scanner/tickets/${encodeURIComponent(code)}/overtime/cash`,
      ),
    overtimeCard: (code: string) =>
      request<RinkTicketView>(
        "POST",
        `/api/scanner/tickets/${encodeURIComponent(code)}/overtime/card`,
      ),
    /** "Буцааж өгсөн": the skates are back. */
    returnTicket: (code: string) =>
      request<RinkTicketView>(
        "POST",
        `/api/scanner/tickets/${encodeURIComponent(code)}/return`,
      ),
    board: () => request<RinkBoard>("GET", "/api/scanner/board"),
    // Касс: sell rink time at the desk.
    cashier: () => request<RinkCashierInfo>("GET", "/api/scanner/cashier"),
    cashierLive: () => request<RinkCashierLive>("GET", "/api/scanner/cashier/live"),
    sell: (input: RinkCashierSaleInput) =>
      request<RinkCashierSale>("POST", "/api/scanner/cashier/sales", input),
    sale: (id: string) =>
      request<RinkCashierSale>("GET", `/api/scanner/cashier/sales/${encodeURIComponent(id)}`),
    cancelSale: (id: string) =>
      request<RinkCashierSale>(
        "POST",
        `/api/scanner/cashier/sales/${encodeURIComponent(id)}/cancel`,
      ),
    /** Today's ticket by its number, to refund it. */
    refundTicket: (number: number) =>
      request<RinkRefundTicket>("GET", `/api/scanner/cashier/refund/${number}`),
    refund: (code: string) =>
      request<RinkRefundTicket>("POST", "/api/scanner/cashier/refund", { code }),
  },

  registerPhone: (input: {
    fullName: string;
    phone: string;
    password: string;
  }) => request<{ phone: string }>("POST", "/api/auth/register/phone", input),

  registerEmail: (input: {
    fullName: string;
    email: string;
    password: string;
  }) => request<{ email: string }>("POST", "/api/auth/register/email", input),

  verifyPhone: (input: { phone: string; code: string }) =>
    request<AuthSessionPayload>("POST", "/api/auth/verify-phone", input),

  login: (input: { identifier: string; password: string }) =>
    request<AuthSessionPayload>("POST", "/api/auth/login", input),

  resendCode: (input: { identifier: string }) =>
    request<{ kind: "phone" | "email"; identifier: string }>(
      "POST",
      "/api/auth/resend-code",
      input,
    ),

  forgotPasswordSend: (input: { phone: string }) =>
    request<{ phone: string }>("POST", "/api/auth/forgot-password/send", input),

  forgotPasswordVerify: (input: { phone: string; code: string }) =>
    request<{ phone: string }>(
      "POST",
      "/api/auth/forgot-password/verify",
      input,
    ),

  forgotPasswordReset: (input: {
    phone: string;
    code: string;
    password: string;
  }) =>
    request<{ phone: string }>(
      "POST",
      "/api/auth/forgot-password/reset",
      input,
    ),

  logout: (refreshToken?: string) =>
    request<void>("POST", "/api/auth/logout", { refresh_token: refreshToken }),

  me: () => request<MeResponse>("GET", "/api/auth/me"),

  updateProfile: (patch: ProfilePatch) =>
    request<void>("PATCH", "/api/auth/me", patch),

  changePassword: (input: { current_password: string; new_password: string }) =>
    request<void>("POST", "/api/auth/change-password", input),

  deleteAccount: () => request<void>("DELETE", "/api/auth/account"),

  listEvents: () => request<DbEvent[]>("GET", "/api/events"),

  listArchivedEvents: () =>
    request<ArchivedEvent[]>("GET", "/api/events/archived"),

  getEventForVOD: (id: string) =>
    request<VODEventDetail>(
      "GET",
      `/api/events/${encodeURIComponent(id)}/replay`,
    ),

  signRecordingUrl: (id: string) =>
    request<SignedRecordingUrl>(
      "POST",
      `/api/recordings/${encodeURIComponent(id)}/sign-url`,
    ),

  buyReplay: (eventId: string) =>
    request<TicketCreateResponse>(
      "POST",
      `/api/events/${encodeURIComponent(eventId)}/buy-replay`,
    ),

  // The public response is cached for a minute. The admin saves whole lists
  // back, so it must never start from a cached copy.
  getHomeContent: async (fresh = false) => {
    if (!fresh) return request<HomeContentResponse>("GET", "/api/content");
    const res = await request<HomeContentResponse>("GET", "/api/admin/content");
    // Until the backend with that route is deployed.
    if (!res.ok && res.status === 404)
      return request<HomeContentResponse>("GET", `/api/content?fresh=${Date.now()}`);
    return res;
  },

  listHistoryFigures: () => request<DbHistoryFigure[]>("GET", "/api/history"),

  getWatchToken: (eventId: string, deviceId: string) =>
    request<{ cams: WatchCam[]; ticket_id: string | null }>(
      "GET",
      `/api/watch/token?event_id=${encodeURIComponent(eventId)}&device_id=${encodeURIComponent(deviceId)}`,
    ),

  watchHeartbeat: (ticketId: string, deviceId: string) =>
    request<{ ok: boolean }>("POST", "/api/watch/heartbeat", {
      ticket_id: ticketId,
      device_id: deviceId,
    }),

  watchRelease: (ticketId: string, deviceId: string) =>
    request<{ ok: boolean }>("POST", "/api/watch/release", {
      ticket_id: ticketId,
      device_id: deviceId,
    }),

  getWatchStatus: () =>
    request<{
      live: boolean;
      checkedAt: number;
      startedAt: number | null;
    }>("GET", "/api/watch/status"),

  createTicket: (input: {
    event_id: string;
    ticket_type?: "live" | "replay";
    tier?: "standard" | "multi3" | "multi5";
    ebarimt_tin?: string;
  }) => request<TicketCreateResponse>("POST", "/api/tickets/create", input),

  getPaymentStatus: (invoiceId: string) =>
    request<PaymentStatus>(
      "GET",
      `/api/payments/status/${encodeURIComponent(invoiceId)}`,
    ),

  listMyTickets: () => request<DbTicket[]>("GET", "/api/tickets/my"),

  refundMyTicket: (id: string) =>
    request<DbTicket>("POST", `/api/tickets/${encodeURIComponent(id)}/refund`),

  admin: {
    listEvents: () =>
      request<(DbEvent & { recording_count: number })[]>(
        "GET",
        "/api/admin/events",
      ),
    getEvent: (id: string) =>
      request<DbEvent>("GET", `/api/admin/events/${id}`),
    createEvent: (input: EventInput) =>
      request<DbEvent>("POST", "/api/admin/events", input),
    updateEvent: (id: string, patch: EventPatch) =>
      request<DbEvent>("PATCH", `/api/admin/events/${id}`, patch),
    deleteEvent: (id: string) =>
      request<{ id: string }>("DELETE", `/api/admin/events/${id}`),
    featureEvent: (id: string) =>
      request<DbEvent>("POST", `/api/admin/events/${id}/feature`),

    listZones: (eventId: string) =>
      request<DbZone[]>(
        "GET",
        `/api/admin/events/${encodeURIComponent(eventId)}/zones`,
      ),
    createZone: (eventId: string, input: ZoneInput) =>
      request<DbZone>(
        "POST",
        `/api/admin/events/${encodeURIComponent(eventId)}/zones`,
        input,
      ),
    updateZone: (eventId: string, zoneId: string, patch: ZonePatch) =>
      request<DbZone>(
        "PATCH",
        `/api/admin/events/${encodeURIComponent(eventId)}/zones/${encodeURIComponent(zoneId)}`,
        patch,
      ),
    deleteZone: (eventId: string, zoneId: string) =>
      request<{ id: string }>(
        "DELETE",
        `/api/admin/events/${encodeURIComponent(eventId)}/zones/${encodeURIComponent(zoneId)}`,
      ),

    listEventRecordings: (eventId: string) =>
      request<DbRecording[]>(
        "GET",
        `/api/admin/events/${encodeURIComponent(eventId)}/recordings`,
      ),
    rediscoverRecordings: (eventId: string) =>
      request<DbRecording[]>(
        "POST",
        `/api/admin/events/${encodeURIComponent(eventId)}/rediscover`,
      ),
    endLive: (eventId: string) =>
      request<{
        stop: {
          total: number;
          stopped: string[];
          alreadyOffline: string[];
          failed: Array<{ arn: string; error: string }>;
        };
        recordings: DbRecording[];
      }>("POST", `/api/admin/events/${encodeURIComponent(eventId)}/end-live`),
    createRecording: (input: {
      event_id: string;
      camera_number: number;
      channel_arn?: string | null;
      s3_bucket?: string | null;
      s3_key_prefix?: string | null;
      master_playlist_path?: string | null;
      duration_seconds?: number | null;
      recording_started_at?: string | null;
      recording_ended_at?: string | null;
    }) => request<DbRecording>("POST", "/api/admin/recordings", input),
    listChannelArns: () =>
      request<{ camera_number: number; arn: string | null }[]>(
        "GET",
        "/api/admin/recordings/channel-arns",
      ),

    replaceContentSection: (
      section: HomeContentSection,
      items:
        | Partial<DbHomeNews>[]
        | Partial<DbHomePartner>[]
        | Partial<DbHomeRoadmap>[]
        | Partial<DbHomeService>[]
        | DbHomeHero[],
    ) => request<unknown[]>("PUT", `/api/admin/content/${section}`, items),

    listHistoryFigures: () =>
      request<DbHistoryFigure[]>("GET", "/api/admin/history"),
    replaceHistoryFigures: (items: Partial<DbHistoryFigure>[]) =>
      request<DbHistoryFigure[]>("PUT", "/api/admin/history", items),

    listTickets: (filter?: {
      status?: TicketStatus | "all";
      eventId?: string;
      from?: string;
      to?: string;
    }) => {
      const qs = new URLSearchParams();
      if (filter?.status) qs.set("status", filter.status);
      if (filter?.eventId) qs.set("eventId", filter.eventId);
      if (filter?.from) qs.set("from", filter.from);
      if (filter?.to) qs.set("to", filter.to);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<AdminTicketRow[]>("GET", `/api/admin/tickets${suffix}`);
    },
    getTicket: (id: string) =>
      request<AdminTicketRow>("GET", `/api/admin/tickets/${id}`),
    refundTicket: (id: string) =>
      request<AdminTicketRow>("POST", `/api/admin/tickets/${id}/refund`),
    deleteTicket: (id: string) =>
      request<{ id: string }>("DELETE", `/api/admin/tickets/${id}`),
    ticketsStats: () =>
      request<AdminTicketStats>("GET", `/api/admin/tickets/stats`),

    createUser: (input: {
      email: string;
      password: string;
      full_name?: string;
      role?: UserRole;
    }) => request<AdminUserRow>("POST", "/api/admin/users", input),
    listUsers: () => request<AdminUserRow[]>("GET", "/api/admin/users"),
    getUser: (id: string) =>
      request<AdminUserRow>("GET", `/api/admin/users/${id}`),
    setUserRole: (id: string, role: UserRole) =>
      request<AdminUserRow>("PATCH", `/api/admin/users/${id}/role`, { role }),
    setUserDisabled: (id: string, disabled: boolean) =>
      request<AdminUserRow>("PATCH", `/api/admin/users/${id}/disabled`, {
        disabled,
      }),
    deleteUser: (id: string) =>
      request<{ id: string }>("DELETE", `/api/admin/users/${id}`),

    rink: {
      list: () => request<AdminRink[]>("GET", "/api/admin/rink"),
      create: (input: AdminRinkInput) =>
        request<AdminRink>("POST", "/api/admin/rink", input),
      update: (id: string, input: AdminRinkInput) =>
        request<AdminRink>("PUT", `/api/admin/rink/${id}`, input),
      /** `day` (YYYY-MM-DD) picks the day for the money and the finished list; today when empty. */
      live: (day?: string | null) =>
        request<AdminRinkLive>("GET", `/api/admin/rink/live${day ? `?date=${encodeURIComponent(day)}` : ""}`),
      /** Every ticket sold from `from` to `to` (YYYY-MM-DD, both included), for the Excel file. */
      export: (from: string, to: string) =>
        request<AdminRinkExport>(
          "GET",
          `/api/admin/rink/export?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        ),
    },

    kiosk: {
      listEvents: () => request<KioskEvent[]>("GET", "/api/admin/kiosk/events"),
      stats: () => request<AdminVenueStats>("GET", "/api/admin/kiosk/stats"),
      sellThrough: (scope?: SellThroughScope) =>
        request<AdminSellThroughReport>(
          "GET",
          `/api/admin/kiosk/sell-through${scope ? `?scope=${scope}` : ""}`,
        ),
      reconciliation: (opts?: { range?: ReconRange; eventId?: string }) => {
        const qs = new URLSearchParams();
        if (opts?.range) qs.set("range", opts.range);
        if (opts?.eventId) qs.set("eventId", opts.eventId);
        const suffix = qs.toString() ? `?${qs.toString()}` : "";
        return request<AdminReconciliationReport>(
          "GET",
          `/api/admin/kiosk/reconciliation${suffix}`,
        );
      },
      admission: (opts?: { eventId?: string; scope?: "onsale" | "all" }) => {
        const qs = new URLSearchParams();
        if (opts?.eventId) qs.set("eventId", opts.eventId);
        if (opts?.scope) qs.set("scope", opts.scope);
        const suffix = qs.toString() ? `?${qs.toString()}` : "";
        return request<AdminAdmissionReport>(
          "GET",
          `/api/admin/kiosk/admission${suffix}`,
        );
      },
      listOrders: (filter?: {
        status?: TicketStatus | "all";
        eventId?: string;
      }) => {
        const qs = new URLSearchParams();
        if (filter?.status) qs.set("status", filter.status);
        if (filter?.eventId) qs.set("eventId", filter.eventId);
        const suffix = qs.toString() ? `?${qs.toString()}` : "";
        return request<AdminVenueOrderRow[]>(
          "GET",
          `/api/admin/kiosk/orders${suffix}`,
        );
      },
      getOrder: (id: string) =>
        request<AdminVenueOrderDetail>(
          "GET",
          `/api/admin/kiosk/orders/${encodeURIComponent(id)}`,
        ),
      createOrder: (input: {
        event_id: string;
        items: KioskOrderItemInput[];
        method: PaymentMethod;
        buyer_phone?: string | null;
      }) =>
        request<KioskCreateOrderResponse>(
          "POST",
          "/api/admin/kiosk/orders",
          input,
        ),
      orderStatus: (id: string) =>
        request<KioskOrderStatus>(
          "GET",
          `/api/admin/kiosk/orders/${encodeURIComponent(id)}/status`,
        ),
      cardResult: (id: string, input: { approved: boolean }) =>
        request<KioskOrderStatus>(
          "POST",
          `/api/admin/kiosk/orders/${encodeURIComponent(id)}/card-result`,
          input,
        ),
      scan: (code: string, eventId?: string | null) =>
        request<KioskScanResult>("POST", "/api/admin/kiosk/scan", {
          code,
          event_id: eventId ?? null,
        }),
      scannedTickets: (opts?: {
        eventId?: string | null;
        kind?: "event" | "rink" | null;
        q?: string;
        limit?: number;
        offset?: number;
      }) => {
        const qs = new URLSearchParams();
        if (opts?.eventId) qs.set("eventId", opts.eventId);
        if (opts?.kind) qs.set("kind", opts.kind);
        if (opts?.q) qs.set("q", opts.q);
        if (opts?.limit != null) qs.set("limit", String(opts.limit));
        if (opts?.offset != null) qs.set("offset", String(opts.offset));
        const suffix = qs.toString() ? `?${qs.toString()}` : "";
        return request<AdminScannedTicketsPage>(
          "GET",
          `/api/admin/kiosk/scanned${suffix}`,
        );
      },
    },

    uploadImage: async (
      file: File,
    ): Promise<ApiResult<{ url: string; key: string }>> => {
      const form = new FormData();
      form.append("file", file);
      const url = `${BASE_URL}/api/admin/uploads/image`;
      let res: Response;
      try {
        res = await authedFetch(url, { method: "POST", body: form });
      } catch (err) {
        return {
          ok: false,
          error: "network_error",
          status: 0,
          details: (err as Error).message,
        };
      }
      let json: Record<string, unknown> = {};
      try {
        json = (await res.json()) as Record<string, unknown>;
      } catch {}
      if (!res.ok || json.ok === false) {
        return {
          ok: false,
          error: (json.error as string) ?? `http_${res.status}`,
          status: res.status,
          details: json,
        };
      }
      return {
        ok: true,
        data: json.data as { url: string; key: string },
      };
    },
  },
};
