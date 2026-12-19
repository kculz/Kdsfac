import {
  loginSchema,
  managerLoginSchema,
  managerLoginResultSchema,
  managerSelectWorkspaceSchema,
  tokensSchema,
  sessionContextSchema,
  deviceActivationKeySchema,
  deviceActivationSchema,
  menuItemSchema,
  kitchenTicketSchema,
  type AuthTokens,
  type SessionContext,
  type MenuItem,
  type KitchenTicket,
  type ManagerWorkspace,
} from "@kdsfac/contracts";
export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export interface Workspace {
  context: SessionContext;
  menu: MenuItem[];
  tickets: KitchenTicket[];
  deviceRequired: boolean;
}
export interface ApiRandomSource {
  randomUUID(): string;
  getRandomValues(array: Uint8Array): Uint8Array;
}
// Tokens and device credentials are intentionally memory-only. This online client is not an offline queue.
export class ApiClient {
  private tokens?: AuthTokens;
  private context?: SessionContext;
  private deviceToken?: string;
  private pendingManagerWorkspaces?: ManagerWorkspace[];
  private generation = 0;
  private pendingPairing?: {
    code: string;
    credential: string;
    key: string;
    applied: boolean;
  };
  private refreshFlight?: { generation: number; promise: Promise<void> };
  constructor(
    private fetcher: typeof fetch = fetch,
    private onSessionLost: () => void = () => {},
    private random: ApiRandomSource = globalThis.crypto,
  ) {
    // Window.fetch requires its owning global object; injected transports keep the same call contract.
    this.fetcher = fetcher.bind(globalThis);
  }
  private async fetchWithin(
    path: string,
    options: RequestInit,
    timeoutMs = 15000,
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await this.fetcher(path, {
        ...options,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }
  private clear() {
    this.tokens = undefined;
    this.context = undefined;
    this.deviceToken = undefined;
    this.pendingManagerWorkspaces = undefined;
    this.refreshFlight = undefined;
    this.pendingPairing = undefined;
    this.generation++;
    this.onSessionLost();
  }
  private assertGeneration(generation: number) {
    if (generation !== this.generation)
      throw new ApiError(
        "SESSION_CHANGED",
        "Session changed; sign in again",
        401,
      );
  }
  private async read(response: Response): Promise<unknown> {
    if (response.status === 204) return undefined;
    let value: unknown;
    try {
      value = await response.json();
    } catch {
      throw new ApiError(
        "INVALID_RESPONSE",
        "Server returned an invalid response",
        response.status,
      );
    }
    if (!response.ok) {
      const error = (value as { error?: { code?: string; message?: string } })
        ?.error;
      throw new ApiError(
        error?.code ?? "REQUEST_FAILED",
        error?.message ?? "Request failed",
        response.status,
      );
    }
    return value;
  }
  async login(input: unknown, deviceToken?: string) {
    const body = loginSchema.parse(input);
    this.clear();
    const generation = this.generation;
    const response = await this.fetchWithin("/api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const tokens = tokensSchema.parse(await this.read(response));
    this.assertGeneration(generation);
    this.tokens = tokens;
    this.deviceToken = deviceToken?.trim() || undefined;
  }
  async loginByEmail(input: unknown) {
    const body = managerLoginSchema.parse(input);
    this.clear();
    const generation = this.generation;
    const response = await this.fetchWithin("/api/v1/manager/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = managerLoginResultSchema.parse(await this.read(response));
    this.assertGeneration(generation);
    if ("selectionRequired" in result) {
      this.pendingManagerWorkspaces = result.workspaces;
      return result;
    }
    this.tokens = result;
    return { selectionRequired: false as const };
  }
  async selectWorkspace(tenantId: string, outletId: string) {
    const generation = this.generation,
      workspace = this.pendingManagerWorkspaces?.find(
        (option) =>
          option.tenantId === tenantId && option.outletId === outletId,
      );
    if (!workspace)
      throw new ApiError(
        "INVALID_WORKSPACE_SELECTION",
        "Choose a workspace from the available list",
        400,
      );
    const body = managerSelectWorkspaceSchema.parse({
      challengeToken: workspace.challengeToken,
      tenantId,
      outletId,
    });
    const response = await this.fetchWithin(
      "/api/v1/manager/auth/select-workspace",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    try {
      const tokens = tokensSchema.parse(await this.read(response));
      this.assertGeneration(generation);
      this.tokens = tokens;
      this.pendingManagerWorkspaces = undefined;
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        generation === this.generation
      )
        this.clear();
      throw error;
    }
  }
  cancelWorkspaceSelection() {
    if (this.pendingManagerWorkspaces) this.clear();
  }
  async activate(key: string) {
    const body = deviceActivationKeySchema.parse({ key });
    const response = await this.fetchWithin("/api/v1/devices/activate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return deviceActivationSchema.parse(await this.read(response));
  }
  private async rotate(generation: number) {
    if (this.refreshFlight?.generation === generation)
      return this.refreshFlight.promise;
    const refreshToken = this.tokens?.refreshToken;
    if (!refreshToken)
      throw new ApiError("NOT_AUTHORIZED", "Sign in to continue", 401);
    const promise = (async () => {
      try {
        const response = await this.fetchWithin("/api/v1/auth/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken }),
        });
        const tokens = tokensSchema.parse(await this.read(response));
        this.assertGeneration(generation);
        this.tokens = tokens;
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.status === 401 &&
          generation === this.generation
        )
          this.clear();
        throw error;
      }
    })();
    this.refreshFlight = { generation, promise };
    try {
      await promise;
    } finally {
      if (this.refreshFlight?.promise === promise)
        this.refreshFlight = undefined;
    }
  }
  async request(
    path: string,
    body?: unknown,
    key?: string,
    method?: string,
    timeoutMs = 15000,
  ): Promise<unknown> {
    const generation = this.generation,
      token = this.tokens?.accessToken;
    if (!token)
      throw new ApiError("NOT_AUTHORIZED", "Sign in to continue", 401);
    if (key && !this.context)
      throw new ApiError(
        "CONTEXT_REQUIRED",
        "Load the outlet context before sending commands",
        409,
      );
    if (key && !this.context!.server.canWrite)
      throw new ApiError(
        "OUTLET_AUTHORITY_CHANGED",
        "Connect to the assigned outlet authority before sending commands",
        409,
      );
    // Freeze the command body, key and epoch before any refresh; retries preserve the original command.
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(this.deviceToken && path !== "/auth/logout"
        ? { "X-Device-Token": this.deviceToken }
        : {}),
      ...(key
        ? {
            "Idempotency-Key": key,
            "X-Authority-Epoch": String(this.context!.authority.epoch),
          }
        : {}),
    };
    const options: RequestInit = {
      method: method ?? (body === undefined ? "GET" : "POST"),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    };
    const send = (access: string) =>
      this.fetchWithin(
        `/api/v1${path}`,
        {
          ...options,
          headers: { ...headers, Authorization: `Bearer ${access}` },
        },
        timeoutMs,
      );
    let response = await send(token);
    this.assertGeneration(generation);
    if (response.status === 401) {
      if (this.tokens?.accessToken === token) await this.rotate(generation);
      this.assertGeneration(generation);
      response = await send(this.tokens!.accessToken);
      this.assertGeneration(generation);
      if (response.status === 401) this.clear();
    }
    const value = await this.read(response);
    this.assertGeneration(generation);
    return value;
  }
  async loadContext() {
    const generation = this.generation;
    const context = sessionContextSchema.parse(await this.request("/context"));
    this.assertGeneration(generation);
    this.context = context;
    return context;
  }
  async workspace(
    options: { includeKitchen?: boolean } = {},
  ): Promise<Workspace> {
    const generation = this.generation;
    const context = await this.loadContext(),
      permissions = context.principal.permissions,
      includeKitchen = options.includeKitchen ?? true;
    const deviceRequired =
      permissions.includes("kitchen.read") &&
      !permissions.includes("orders.read") &&
      !context.principal.deviceId;
    const [menu, tickets] = await Promise.all([
      permissions.includes("orders.read")
        ? this.request("/menu/items").then((value) =>
            menuItemSchema.array().parse(value),
          )
        : Promise.resolve([]),
      includeKitchen && permissions.includes("kitchen.read") && !deviceRequired
        ? this.request("/kitchen/tickets").then((value) =>
            kitchenTicketSchema.array().parse(value),
          )
        : Promise.resolve([]),
    ]);
    this.assertGeneration(generation);
    return { context, menu, tickets, deviceRequired };
  }
  async switchOutlet(
    outletId: string,
    options: { includeKitchen?: boolean } = {},
  ) {
    const generation = this.generation;
    const tokens = tokensSchema.parse(
      await this.request("/auth/switch-outlet", { outletId }),
    );
    this.assertGeneration(generation);
    this.generation++;
    this.tokens = tokens;
    this.context = undefined;
    this.deviceToken = undefined;
    this.pendingPairing = undefined;
    this.refreshFlight = undefined;
    return this.workspace(options);
  }
  async pair(code: string) {
    const generation = this.generation;
    if (!this.pendingPairing || this.pendingPairing.code !== code) {
      const bytes = this.random.getRandomValues(new Uint8Array(32));
      const credential = btoa(String.fromCharCode(...bytes))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "");
      this.pendingPairing = {
        code,
        credential,
        key: this.random.randomUUID(),
        applied: false,
      };
    }
    const pending = this.pendingPairing;
    if (!pending.applied) {
      await this.request(
        "/devices/pair",
        { code: pending.code, credential: pending.credential },
        pending.key,
      );
      this.assertGeneration(generation);
      pending.applied = true;
    }
    this.assertGeneration(generation);
    this.deviceToken = pending.credential;
    return this.workspace();
  }
  /** Only expose on an explicit user copy action; never persist or log this. */
  reconnectCredential(): string {
    if (!this.deviceToken) throw new Error("No enrolled display credential");
    return this.deviceToken;
  }
  async logout() {
    const generation = this.generation;
    try {
      if (this.tokens)
        await this.request("/auth/logout", undefined, undefined, "POST");
    } finally {
      if (this.generation === generation) this.clear();
    }
  }
}
