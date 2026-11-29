// 触发解析：纯函数，无外部依赖，方便单元测试。
//
// 触发方式只有一种：提及机器人用户名——消息中包含 “@<MY_USERNAME>”。
// （回复机器人消息续聊、私聊直通在 handlers 里另行判定。）
// 2026-11-15 用户明令：@ai、@ab 这类触发词全部取消——它们曾让两个机器人
// 互相触发死循环刷屏，且和 @用户名 提及功能重复。

/** 默认提供方名字（.env 里配置的接口）。 */
export const DEFAULT_PROVIDER = "default";

/**
 * 解析一条消息文本，判断它是否触发了机器人，并提取问题。
 *
 * @param {string} text 消息全文
 * @param {object} options
 * @param {string} [options.username] 机器人用户名（不带 @）
 * @param {string} [options.defaultProvider] 默认提供方名字（号主用 /ai 换模型 设的；
 *   缺省回退到名为 "default" 的提供方）
 * @param {boolean} [options.usernameTrigger] 用户名触发开关（默认开）。
 *   关时普通用户（role="user"）的 @用户名 提及不触发；号主/管理员不受影响。
 * @param {string} [options.role] 发言者档位："owner" / "admin" / "user"，只影响上面的开关判定
 * @returns {null | {kind: "mention", trigger: string, providerName: string, question: string}}
 */
/** 用户名提及的正则：完整匹配 @用户名，后一位不得是用户名合法字符（字母/数字/下划线）；TG 用户名不分大小写。global=true 时供整串替换用。 */
export function mentionRegex(username, global = false) {
  const esc = String(username).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`@${esc}(?![A-Za-z0-9_])`, global ? "gi" : "i");
}

export function parseTrigger(text, options = {}) {
  const { username = "", defaultProvider = "", usernameTrigger = true, role = "owner" } = options;
  if (!text || typeof text !== "string") return null;

  const mention = username ? `@${username}` : null;

  // 提及用户名：出现在消息任意位置都算触发，问题是去掉提及后的剩余文本。
  // 必须按完整用户名匹配：@ 本名后面紧跟字母/数字/下划线的其实是别人的用户名
  // （本名 abc、对方 abcd），子串包含会误触发（v0.9.5 实测：@deepseekforkurumitokisaki2
  // 把 @deepseekforkurumitokisaki 误判成被提及）。TG 用户名不分大小写，一并兼容。
  // 用户名触发被号主关掉时，普通用户的提及不算触发。
  const mentionBlocked = usernameTrigger === false && role === "user";
  if (mention && !mentionBlocked && mentionRegex(username).test(text)) {
    // 剥掉提及后，紧跟提及的逗号/冒号多半只是说话习惯（「@bot，帮我看看」），
    // 留在问题开头会让公开命令的精确匹配（question === "/ai 账单"）落空。
    const question = text
      .replace(mentionRegex(username, true), " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[，,、：:；;]+/, "")
      .trim();
    return {
      kind: "mention",
      trigger: mention,
      providerName:
        typeof defaultProvider === "string" && defaultProvider ? defaultProvider : DEFAULT_PROVIDER,
      question,
    };
  }

  return null;
}

/**
 * 这条消息回复的是不是机器人本账号自己发出的消息（回复续聊的判定）。
 * 满足任一条件即算：被回复消息 out 为 true（本账号发出），
 * 或被回复消息的 senderId 等于本账号 ID。
 *
 * @param {object|null} replied 被回复的消息对象（GramJS Message 或同形对象）
 * @param {string|number} selfId 本账号的数字 ID
 * @returns {boolean}
 */
export function isReplyToSelf(replied, selfId) {
  if (!replied || selfId === undefined || selfId === null || String(selfId) === "") return false;
  if (replied.out === true) return true;
  if (replied.senderId === undefined || replied.senderId === null) return false;
  const sid = String(replied.senderId);
  return sid !== "" && sid === String(selfId);
}

/** 号主命令前缀：只认 “/ai ”（用户定版规矩）。 */
export const OWNER_COMMAND_PREFIX = "/ai ";

/**
 * 判断文本是不是号主命令：以 “/ai ” 开头（号主身份由调用方另行校验）。
 * 返回去掉前缀后的命令正文；不是命令则返回 null。
 * 注意：只有以 “/ai ” 开头的文本才是命令，“@ai …” 之类一律返回 null。
 */
export function parseOwnerCommand(text) {
  if (!text || typeof text !== "string") return null;
  if (!text.startsWith(OWNER_COMMAND_PREFIX)) return null;
  const body = text.slice(OWNER_COMMAND_PREFIX.length).trim();
  return body.length > 0 ? body : null;
}

/**
 * 群里「@机器人用户名 /ai 命令」的解析：消息不以 /ai 开头、而是以 @用户名 提及开头，
 * 剥掉开头的提及（及随后的空格）后，余下文本若以 “/ai ” 开头，就按号主命令解析。
 * 只供号主使用（调用方先验身份）：普通用户 @机器人发 /ai 帮助 仍走公开帮助，不会升成命令。
 * @param {string} text 消息全文
 * @param {string} username 机器人用户名（不带 @）
 * @returns {string|null} 命令正文（去掉 “/ai ” 前缀）；不是这种形态返回 null
 */
export function parseMentionOwnerCommand(text, username) {
  if (!text || typeof text !== "string" || !username) return null;
  const trimmed = text.trimStart();
  const m = new RegExp(`^${mentionRegex(username).source}`, "i").exec(trimmed);
  if (!m) return null;
  // 提及后常跟一个逗号/冒号再接命令（「@bot，/ai 账单」，2026-11-24 茶话会实测）：
  // 只剥空格的话余下文本以「，」开头、命令解析不中，会掉进普通聊天让模型乱答。
  const rest = trimmed.slice(m[0].length).replace(/^[\s，,、：:；;]+/, "");
  return parseOwnerCommand(rest);
}

/** 帮助类问题（触发后提取出的问题恰好是这几个写法之一，就走代码写死的帮助，不调模型）。 */
const HELP_QUERIES = new Set(["帮助", "help", "/ai 帮助"]);

/**
 * 判断提取出的问题是不是在要帮助：容忍首尾空格、内部多余空白，英文不分大小写。
 * 只认整句恰好等于上述写法，「帮助我」「请给我帮助」之类不算。
 */
export function isHelpQuery(text) {
  if (!text || typeof text !== "string") return false;
  const normalized = text.trim().replace(/\s+/g, " ").toLowerCase();
  return HELP_QUERIES.has(normalized);
}

/**
 * 两步选择（pending）中途取消判定：发「取消 / 退出 / 算了 / cancel / exit」可立即终止，
 * 不必干等 60 秒超时。等纯数字选项时发「0」也算取消；但像「限额」第二步 `0 = 不限` 时
 * 调用方应传 `allowZero = false`。
 */
export function isPendingCancelText(text, allowZero = true) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return false;
  if (allowZero && t === "0") return true;
  return /^(取消|退出|算了|不用了|cancel|exit|quit)$/.test(t);
}

/**
 * 号主输错 `/ai <命令>` 时推荐最接近的真实命令（最多 limit 条）。
 * 用前缀/子串命中 + 字符集合重合度打分，纯函数可单测。
 */
export function suggestOwnerCommands(input, knownCommands, limit = 3) {
  const raw = String(input || "").trim().split(/\s+/)[0].toLowerCase();
  if (!raw || !Array.isArray(knownCommands) || knownCommands.length === 0) return [];
  const rawChars = new Set(raw);
  const scored = [];
  for (const cmd of knownCommands) {
    const c = String(cmd || "").toLowerCase();
    if (!c) continue;
    let score = 0;
    if (c.includes(raw) || raw.includes(c)) score += 3;
    let common = 0;
    for (const ch of rawChars) {
      if (c.includes(ch)) common++;
    }
    const union = new Set([...rawChars, ...c]).size || 1;
    score += (common / union) * 2;
    if (score >= 0.8) scored.push({ cmd, score });
  }
  scored.sort((a, b) => b.score - a.score || a.cmd.length - b.cmd.length);
  return scored.slice(0, limit).map((x) => x.cmd);
}
