const EPIC_USER_AGENT =
  "Fortnite/++Fortnite+Release-31.00-CL-36000000 Windows/10.0.19045.1.256.64bit";
const EPIC_TOKEN_URL =
  "https://account-public-service-prod.ol.epicgames.com/account/api/oauth/token";
const EPIC_WORLD_INFO_URL =
  "https://fngw-mcp-gc-livefn.ol.epicgames.com/fortnite/api/game/v2/world/info";
const CACHE_KEY = "vbucks:latest";
const CACHE_TTL_SECONDS = 1800; // 30 minutes (max 48 Epic requests/day)

interface CachedVbucksResult {
  dayKey: string;
  message: string;
  missionsCount: number;
  updatedAt: number;
}

type AppEnv = Env & {
  EPIC_ACCOUNT_ID: string;
  EPIC_DEVICE_ID: string;
  EPIC_SECRET: string;
  EPIC_BASIC_AUTH: string;
  TELEGRAM_CHAT_ID: string;
  TELEGRAM_TOKEN?: string;
  TELEGRAM_BOT_TOKEN?: string;
  WEBHOOK_SECRET?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
};

interface EpicTokenResponse {
  access_token?: string;
}

interface Theater {
  uniqueId?: string;
  displayName?: string | { en?: string };
}

interface MissionDifficultyInfo {
  rowName?: string;
}

interface AvailableMission {
  tileIndex: number;
  missionGenerator?: string;
  missionDifficultyInfo?: MissionDifficultyInfo;
}

interface MissionGroup {
  theaterId: string;
  availableMissions?: AvailableMission[];
}

interface RewardItem {
  itemType?: string;
  quantity?: number;
}

interface AvailableMissionAlert {
  tileIndex: number;
  missionAlertRewards?: {
    items?: RewardItem[];
  };
}

interface MissionAlertGroup {
  theaterId: string;
  availableMissionAlerts?: AvailableMissionAlert[];
}

interface WorldInfoResponse {
  theaters?: Theater[];
  missions?: MissionGroup[];
  missionAlerts?: MissionAlertGroup[];
}

interface VbucksAlertMatch {
  theaterId: string;
  tileIndex: number;
  quantity: number;
}

interface VbucksMission {
  zoneName: string;
  zoneOrder: number;
  powerValue: number;
  powerLabel: string;
  missionType: string;
  quantity: number;
}

interface TelegramUpdate {
  message?: {
    chat?: {
      id?: number | string;
    };
    text?: string;
  };
}

const ZONE_MAP: Record<string, { name: string; order: number }> = {
  Stonewood: { name: "Камнелесье", order: 1 },
  Plankerton: { name: "Планкертон", order: 2 },
  "Canny Valley": { name: "Вещая долина", order: 3 },
  "Twine Peaks": { name: "Линч-Пикс", order: 4 },
};

const DIFFICULTY_POWER_MAP: Record<string, number> = {
  Theater_Tutorial_Zone1: 1,
  Theater_Start_Zone1: 3,
  Theater_Start_Zone2: 5,
  Theater_Start_Zone3: 9,
  Theater_Start_Zone4: 15,
  Theater_Start_Zone5: 19,
  Theater_Start_Group_Zone3: 9,
  Theater_Start_Group_Zone4: 15,
  Theater_Start_Group_Zone5: 19,
  Theater_Normal_Zone1: 19,
  Theater_Normal_Zone2: 23,
  Theater_Normal_Zone3: 28,
  Theater_Normal_Zone4: 34,
  Theater_Normal_Zone5: 40,
  Theater_Normal_Group_Zone1: 19,
  Theater_Normal_Group_Zone2: 23,
  Theater_Normal_Group_Zone3: 28,
  Theater_Normal_Group_Zone4: 34,
  Theater_Normal_Group_Zone5: 40,
  Theater_Hard_Zone1: 46,
  Theater_Hard_Zone2: 52,
  Theater_Hard_Zone3: 58,
  Theater_Hard_Zone4: 64,
  Theater_Hard_Zone5: 70,
  Theater_Hard_Zone5_Dudebro: 70,
  Theater_Hard_Group_Zone1: 46,
  Theater_Hard_Group_Zone2: 52,
  Theater_Hard_Group_Zone3: 58,
  Theater_Hard_Group_Zone4: 64,
  Theater_Hard_Group_Zone5: 70,
  Theater_Nightmare_Zone1: 76,
  Theater_Nightmare_Zone2: 82,
  Theater_Nightmare_Zone3: 88,
  Theater_Nightmare_Zone4: 94,
  Theater_Nightmare_Zone5: 100,
  Theater_Nightmare_Zone10_Dudebro: 140,
  Theater_Nightmare_Group_Zone1: 76,
  Theater_Nightmare_Group_Zone2: 82,
  Theater_Nightmare_Group_Zone3: 88,
  Theater_Nightmare_Group_Zone4: 94,
  Theater_Nightmare_Group_Zone5: 100,
  Theater_Endgame_Zone1: 108,
  Theater_Endgame_Zone2: 116,
  Theater_Endgame_Zone3: 124,
  Theater_Endgame_Zone4: 132,
  Theater_Endgame_Zone5: 140,
  Theater_Endgame_Group_Zone1: 108,
  Theater_Endgame_Group_Zone2: 116,
  Theater_Endgame_Group_Zone3: 124,
  Theater_Endgame_Group_Zone4: 132,
  Theater_Endgame_Group_Zone5: 140,
  Theater_Endgame_Group_Zone6: 160,
};

function getTelegramToken(env: AppEnv): string {
  const token = env.TELEGRAM_TOKEN ?? env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error("Missing Telegram bot token");
  }
  return token;
}

function getWebhookSecret(env: AppEnv): string {
  const secret = env.WEBHOOK_SECRET ?? env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error("Missing Telegram webhook secret");
  }
  return secret;
}

function resolveTheaterDisplayName(theater: Theater): string {
  if (typeof theater.displayName === "string") {
    return theater.displayName;
  }
  if (theater.displayName && typeof theater.displayName.en === "string") {
    return theater.displayName.en;
  }
  return theater.uniqueId ?? "Неизвестная зона";
}

function formatZone(rawDisplayName: string): { name: string; order: number } {
  return ZONE_MAP[rawDisplayName] ?? { name: rawDisplayName, order: 99 };
}

function formatPower(rowName?: string): { value: number; label: string } {
  if (!rowName) {
    return { value: 9999, label: "?" };
  }
  const basePower = DIFFICULTY_POWER_MAP[rowName];
  if (basePower !== undefined) {
    const suffix = rowName.includes("_Group_") ? " (4x)" : "";
    return { value: basePower, label: `${basePower}${suffix}` };
  }
  return { value: 9999, label: rowName };
}

function formatMissionType(missionGenerator?: string): string {
  if (!missionGenerator) {
    return "Неизвестная миссия";
  }
  if (missionGenerator.includes("1Gate") || missionGenerator.includes("Cat1FtS")) {
    return "Борьба с Бурей (кат. 1)";
  }
  if (missionGenerator.includes("2Gates")) {
    return "Борьба с Бурей (кат. 2)";
  }
  if (missionGenerator.includes("3Gates")) {
    return "Борьба с Бурей (кат. 3)";
  }
  if (missionGenerator.includes("4Gates")) {
    return "Борьба с Бурей (кат. 4)";
  }
  if (
    missionGenerator.includes("RtL") ||
    missionGenerator.includes("RideTheLightning")
  ) {
    return "Навстречу молнии";
  }
  if (
    missionGenerator.includes("RtD") ||
    missionGenerator.includes("RetrieveTheData") ||
    missionGenerator.includes("LaunchTheBalloon") ||
    missionGenerator.includes("LtB")
  ) {
    return "Сбор данных";
  }
  if (missionGenerator.includes("DtB")) {
    return "Доставка бомбы";
  }
  if (missionGenerator.includes("RtS")) {
    return "Ремонт убежища";
  }
  if (missionGenerator.includes("EtShelter")) {
    return "Эвакуация убежища";
  }
  if (
    missionGenerator.includes("DtE") ||
    missionGenerator.includes("DestroyTheEncampments")
  ) {
    return "Уничтожение лагерей";
  }
  if (
    missionGenerator.includes("EtSurvivors") ||
    missionGenerator.includes("EvacuateTheSurvivors")
  ) {
    return "Спасение выживших";
  }
  if (missionGenerator.includes("BuildtheRadarGrid")) {
    return "Строительство радарной сети";
  }
  if (missionGenerator.includes("EliminateAndCollect")) {
    return "Уничтожение и сбор";
  }
  if (missionGenerator.includes("Resupply")) {
    return "Пополнение запасов";
  }
  if (missionGenerator.includes("RefuelTheBase")) {
    return "Заправка базы";
  }
  if (missionGenerator.includes("HTM")) {
    return "Охота на титана";
  }
  if (missionGenerator.includes("LtR")) {
    return "Запуск ракеты";
  }
  if (missionGenerator.includes("PtS")) {
    return "Защита серверов";
  }
  if (missionGenerator.includes("DUDEBRO")) {
    return "Король Бури";
  }

  const lastDot = missionGenerator.lastIndexOf(".");
  const lastSlash = missionGenerator.lastIndexOf("/");
  let assetName = missionGenerator.slice(Math.max(lastDot, lastSlash) + 1);
  if (assetName.startsWith("MissionGen_")) {
    assetName = assetName.slice("MissionGen_".length);
  }
  if (assetName.endsWith("_C")) {
    assetName = assetName.slice(0, -2);
  }
  return assetName || "Неизвестная миссия";
}

async function getEpicAccessToken(env: AppEnv): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "device_auth",
    account_id: env.EPIC_ACCOUNT_ID,
    device_id: env.EPIC_DEVICE_ID,
    secret: env.EPIC_SECRET,
    token_type: "eg1",
  });

  const response = await fetch(EPIC_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${env.EPIC_BASIC_AUTH}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": EPIC_USER_AGENT,
    },
    body: body.toString(),
  });

  if (!response.ok) {
    throw new Error(`Epic OAuth failed with HTTP ${response.status}`);
  }

  const data = await response.json<EpicTokenResponse>();
  if (!data.access_token) {
    throw new Error("Epic OAuth response missing access_token");
  }
  return data.access_token;
}

async function fetchWorldInfo(accessToken: string): Promise<WorldInfoResponse> {
  const response = await fetch(EPIC_WORLD_INFO_URL, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": EPIC_USER_AGENT,
    },
  });

  if (!response.ok) {
    throw new Error(`Epic world/info failed with HTTP ${response.status}`);
  }

  return response.json<WorldInfoResponse>();
}

function extractVbucksMissions(worldInfo: WorldInfoResponse): VbucksMission[] {
  const matches: VbucksAlertMatch[] = [];
  const neededTheaters = new Set<string>();
  const neededKeys = new Set<string>();

  for (const group of worldInfo.missionAlerts ?? []) {
    for (const alert of group.availableMissionAlerts ?? []) {
      let vbucksQty = 0;
      for (const item of alert.missionAlertRewards?.items ?? []) {
        if (
          typeof item.itemType === "string" &&
          item.itemType.includes("currency_mtxswap")
        ) {
          vbucksQty += item.quantity ?? 0;
        }
      }
      if (vbucksQty > 0) {
        matches.push({
          theaterId: group.theaterId,
          tileIndex: alert.tileIndex,
          quantity: vbucksQty,
        });
        neededTheaters.add(group.theaterId);
        neededKeys.add(`${group.theaterId}:${alert.tileIndex}`);
      }
    }
  }

  if (matches.length === 0) {
    return [];
  }

  const theaterNames = new Map<string, string>();
  for (const theater of worldInfo.theaters ?? []) {
    if (theater.uniqueId && neededTheaters.has(theater.uniqueId)) {
      theaterNames.set(theater.uniqueId, resolveTheaterDisplayName(theater));
    }
  }

  const matchedMissions = new Map<string, AvailableMission>();
  for (const group of worldInfo.missions ?? []) {
    if (!neededTheaters.has(group.theaterId)) {
      continue;
    }
    for (const mission of group.availableMissions ?? []) {
      const key = `${group.theaterId}:${mission.tileIndex}`;
      if (neededKeys.has(key)) {
        matchedMissions.set(key, mission);
      }
    }
  }

  const result: VbucksMission[] = [];
  for (const match of matches) {
    const rawZone = theaterNames.get(match.theaterId) ?? match.theaterId;
    const zone = formatZone(rawZone);
    const mission = matchedMissions.get(`${match.theaterId}:${match.tileIndex}`);
    const power = formatPower(mission?.missionDifficultyInfo?.rowName);
    const missionType = formatMissionType(mission?.missionGenerator);

    result.push({
      zoneName: zone.name,
      zoneOrder: zone.order,
      powerValue: power.value,
      powerLabel: power.label,
      missionType,
      quantity: match.quantity,
    });
  }

  result.sort((a, b) => {
    if (a.zoneOrder !== b.zoneOrder) {
      return a.zoneOrder - b.zoneOrder;
    }
    return a.powerValue - b.powerValue;
  });

  return result;
}

function formatVbucksMessage(missions: VbucksMission[]): string {
  if (missions.length === 0) {
    return "Сегодня миссий с В-баксами нет.";
  }

  let total = 0;
  const lines: string[] = ["Миссии с В-баксами сегодня:", ""];
  for (const mission of missions) {
    total += mission.quantity;
    lines.push(
      `• ${mission.zoneName} | ⚡ ${mission.powerLabel} | ${mission.missionType} — ${mission.quantity} В-баксов`,
    );
  }
  lines.push("", `Итого: ${total} В-баксов`);
  return lines.join("\n");
}

async function getCurrentVbucksMissions(env: AppEnv): Promise<VbucksMission[]> {
  const token = await getEpicAccessToken(env);
  const worldInfo = await fetchWorldInfo(token);
  return extractVbucksMissions(worldInfo);
}

function getUtcDayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

async function refreshVbucksCache(env: AppEnv): Promise<CachedVbucksResult> {
  const missions = await getCurrentVbucksMissions(env);
  const entry: CachedVbucksResult = {
    dayKey: getUtcDayKey(),
    message: formatVbucksMessage(missions),
    missionsCount: missions.length,
    updatedAt: Date.now(),
  };
  await env.VBUCKS_CACHE.put(CACHE_KEY, JSON.stringify(entry), {
    expirationTtl: CACHE_TTL_SECONDS,
  });
  return entry;
}

async function getVbucksResultCached(
  env: AppEnv,
): Promise<{ result: CachedVbucksResult; cacheHit: boolean }> {
  const cached = await env.VBUCKS_CACHE.get<CachedVbucksResult>(
    CACHE_KEY,
    "json",
  );
  if (cached && cached.dayKey === getUtcDayKey()) {
    return { result: cached, cacheHit: true };
  }
  const result = await refreshVbucksCache(env);
  return { result, cacheHit: false };
}

async function sendTelegramMessage(
  token: string,
  chatId: string,
  text: string,
): Promise<void> {
  const response = await fetch(
    `https://api.telegram.org/bot${token}/sendMessage`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        chat_id: chatId,
        text,
      }),
    },
  );

  if (!response.ok) {
    throw new Error(`Telegram sendMessage failed with HTTP ${response.status}`);
  }
}

async function verifyWebhookSecret(
  provided: string | null,
  expected: string,
): Promise<boolean> {
  if (!provided) {
    return false;
  }
  const encoder = new TextEncoder();
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(providedHash, expectedHash);
}

function extractCommand(text?: string): string | null {
  if (!text) {
    return null;
  }
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) {
    return null;
  }
  const spaceIndex = trimmed.search(/\s/);
  const token = spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex);
  const atIndex = token.indexOf("@");
  return (atIndex === -1 ? token : token.slice(0, atIndex)).toLowerCase();
}

export default {
  async scheduled(
    controller: ScheduledController,
    env: AppEnv,
    _ctx: ExecutionContext,
  ): Promise<void> {
    try {
      const result = await refreshVbucksCache(env);
      let sent = false;
      if (result.missionsCount > 0) {
        await sendTelegramMessage(
          getTelegramToken(env),
          env.TELEGRAM_CHAT_ID,
          result.message,
        );
        sent = true;
      }
      console.log(
        JSON.stringify({
          event: "scheduled_check",
          cron: controller.cron,
          missionsCount: result.missionsCount,
          sent,
          cached: true,
        }),
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "scheduled_error",
          cron: controller.cron,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      throw error;
    }
  },

  async fetch(
    request: Request,
    env: AppEnv,
    _ctx: ExecutionContext,
  ): Promise<Response> {
    try {
      const providedSecret = request.headers.get(
        "X-Telegram-Bot-Api-Secret-Token",
      );
      const isAuthorized = await verifyWebhookSecret(
        providedSecret,
        getWebhookSecret(env),
      );
      if (!isAuthorized) {
        return new Response("Forbidden", { status: 403 });
      }

      if (request.method !== "POST") {
        return new Response("Method Not Allowed", { status: 405 });
      }

      let update: TelegramUpdate;
      try {
        update = await request.json<TelegramUpdate>();
      } catch {
        return new Response("Bad Request", { status: 400 });
      }

      const chatId = update.message?.chat?.id;
      if (chatId === undefined || String(chatId) !== env.TELEGRAM_CHAT_ID) {
        return new Response("OK", { status: 200 });
      }

      const command = extractCommand(update.message?.text);
      if (command === "/check" || command === "/start") {
        const { result, cacheHit } = await getVbucksResultCached(env);
        await sendTelegramMessage(
          getTelegramToken(env),
          env.TELEGRAM_CHAT_ID,
          result.message,
        );
        console.log(
          JSON.stringify({
            event: "webhook_command",
            command,
            missionsCount: result.missionsCount,
            cacheHit,
          }),
        );
      }

      return new Response("OK", { status: 200 });
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "webhook_error",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return new Response("Internal Server Error", { status: 500 });
    }
  },
} satisfies ExportedHandler<AppEnv>;
