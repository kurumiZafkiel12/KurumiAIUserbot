// 生图：带 image 标记的提供方不进聊天池，只用来生图。
// 触发判定（审计 K062-16 收紧）：旧版是几十个子串触发词，太宽——「生成一个」
// 会命中「生成一个 Python 函数」、「来一个」会命中「来一个笑话」。新版按句式判定：
// ① 固定短语（画图/生成图片等整词就是生图说法）；
// ② 生成类动词（生成/做/设计/来/弄…）后面必须带图像类名词（图/图片/壁纸/头像…），
//    可以隔着量词与少量字（如「生成一张 猫的图片」）；
// ③ 画/绘制自带产出图像的语义，动词+量词（如「画一张」「画只猫」）即算生图。
// 请求构造与结果解析是纯函数，可单测。

/** 图像类名词：生成类动词后面必须出现它才算生图。 */
const IMAGE_NOUNS = [
  "证件照", "表情包", "实景照",
  "图片", "图像", "图画", "照片", "相片", "壁纸", "头像", "封面", "海报",
  "插画", "插图", "漫画", "贴纸", "图标", "画作", "油画", "水彩画", "素描",
  "原画", "立绘", "自拍", "图", "画",
];

/** 固定短语：整词命中即生图。 */
const FIXED_PHRASES = [
  "生成图片", "生成图像", "生成照片", "生成头像", "生成壁纸", "生成封面", "生成海报",
  "画图", "作图", "出图", "做图",
];

/** 生成类动词（长词在前，匹配时优先）。 */
const VERBS = ["生成", "生产", "制作", "设计", "绘制", "做", "弄", "搞", "来", "出", "整", "画", "创作"];

/** 画/绘制：动词+量词即成立，不必再出现图像名词。 */
const DRAW_VERBS = new Set(["画", "绘制"]);

/** 量词（长词在前）。 */
const QUANTIFIERS = ["一张", "一幅", "一个", "一只", "一份", "一副", "张", "幅", "个", "只", "份", "副"];

/** 有量词时，图像名词可以隔着这么多字出现（如「生成一张 猫的图片」）。 */
const NOUN_WINDOW = 6;

/** 在 rest 开头附近找图像名词：返回 {index, noun} 或 null。 */
function findImageNoun(rest) {
  let best = null;
  for (const noun of IMAGE_NOUNS) {
    const idx = rest.indexOf(noun);
    if (idx >= 0 && idx <= NOUN_WINDOW && (!best || idx < best.index || (idx === best.index && noun.length > best.noun.length))) {
      best = { index: idx, noun };
    }
  }
  return best;
}

/**
 * 在问题里找生图触发片段，返回 {start, end}（end 为剥离 prompt 时要删掉的右界）或 null。
 * 判定规则见文件头注释。
 */
function findImageGenTrigger(q) {
  for (const p of FIXED_PHRASES) {
    const i = q.indexOf(p);
    if (i >= 0) return { start: i, end: i + p.length };
  }
  for (let i = 0; i < q.length; i++) {
    for (const verb of VERBS) {
      if (!q.startsWith(verb, i)) continue;
      let j = i + verb.length;
      let quantifier = "";
      for (const qt of QUANTIFIERS) {
        if (q.startsWith(qt, j)) {
          quantifier = qt;
          j += qt.length;
          break;
        }
      }
      // 画/绘制 + 量词：宾语可以是任意内容物（画一张猫、画只柴犬都算）。
      if (DRAW_VERBS.has(verb) && quantifier) return { start: i, end: j };
      const hit = findImageNoun(q.slice(j));
      if (!hit) continue;
      if (hit.index === 0) {
        // 图像名词紧跟动词/量词：整段都是触发语，prompt 剥离时一并去掉。
        return { start: i, end: j + hit.noun.length };
      }
      if (quantifier) {
        // 隔着几个字才出现图像名词（如「生成一张 猫的图片」）：只剥动词+量词，
        // 后面的描述（猫的图片）留作 prompt。
        return { start: i, end: j };
      }
      // 无量词又隔着字才出现图像名词（如「来看看图片」）：不算生图，太容易误伤。
    }
  }
  return null;
}

/** 是不是生图请求。 */
export function isImageGenRequest(question) {
  const q = String(question || "");
  if (!q) return false;
  return findImageGenTrigger(q) !== null;
}

/**
 * 带图消息专用的宽松生图判定。严格判定要求动词与图像名词紧贴或隔着量词，
 * 「生成同样的图片」（动词后隔着「同样的」、又没量词）会被判否——2026-11-27
 * 群里实测：用户给图配字「生成同样的图片」，整条被识图通道吞掉，识图模型没有
 * 生图工具、只能回「没有可用的生图工具」。消息本身带着图时语境已经明确：
 * 动词后在窗口内出现图像名词就算生图意图，不再要求量词。纯文字消息不用这个
 * （无图时「生成一个函数的图片说明」之类说法太多，仍走严格判定防误伤）。
 */
const LOOSE_NOUN_WINDOW = 16; // 宽松判定扫得远些：「生成把肥鱼的改成另一种风格的图片」名词离动词 11 字
const TEXT_OBJECT_WORDS = ["说明", "文字", "文案", "介绍", "描述", "标题"];

/** 宽松版找图像名词（在 slice 开头 LOOSE_NOUN_WINDOW 字内）：名词后面紧跟说明/文字等
 * 词时，它只是修饰语（真对象是文字），跳过不算。 */
function findLooseImageNoun(slice) {
  const end = Math.min(slice.length, LOOSE_NOUN_WINDOW);
  for (let i = 0; i < end; i++) {
    const noun = IMAGE_NOUNS.find((n) => slice.startsWith(n, i));
    if (!noun) continue;
    let after = slice.slice(i + noun.length, i + noun.length + 3);
    if (after.startsWith("的")) after = after.slice(1);
    if (TEXT_OBJECT_WORDS.some((w) => after.startsWith(w))) continue;
    return noun;
  }
  return null;
}

/** 「生成一张图片说明」这类句式：图像名词只是修饰语、真对象是文字。名词前有生成
 * 类动词、名词后紧跟（可隔「的」）说明/文字等词时命中——严格判定会先被
 * 「生成+量词+图片」骗到，所以要在宽松入口先拦。 */
function isTextObjectRequest(q) {
  for (const noun of IMAGE_NOUNS) {
    let idx = q.indexOf(noun);
    while (idx !== -1) {
      let after = q.slice(idx + noun.length, idx + noun.length + 3);
      if (after.startsWith("的")) after = after.slice(1);
      if (TEXT_OBJECT_WORDS.some((w) => after.startsWith(w))) {
        const before = q.slice(0, idx);
        if (VERBS.some((v) => before.includes(v))) return true;
      }
      idx = q.indexOf(noun, idx + noun.length);
    }
  }
  return false;
}

export function isLooseImageGenRequest(question) {
  const q = String(question || "");
  if (!q) return false;
  if (isTextObjectRequest(q)) return false;
  if (isImageGenRequest(q)) return true;
  for (let i = 0; i < q.length; i++) {
    for (const verb of VERBS) {
      if (!q.startsWith(verb, i)) continue;
      let j = i + verb.length;
      for (const qt of QUANTIFIERS) {
        if (q.startsWith(qt, j)) {
          j += qt.length;
          break;
        }
      }
      if (findLooseImageNoun(q.slice(j))) return true;
    }
  }
  return false;
}

/**
 * 从问题里剥掉生图触发片段，剩下的就是画面描述（prompt）。
 * 顺带清掉残留的请求前缀（帮我/给我/能…）与句尾语气词（吗/么）。
 */
export function extractImagePrompt(question) {
  const q = String(question || "");
  const trigger = findImageGenTrigger(q);
  if (!trigger) return q.trim();
  let out = `${q.slice(0, trigger.start)} ${q.slice(trigger.end)}`;
  out = out.replace(/\s+/g, " ").trim();
  out = out.replace(/^(帮我|给我|请帮我|请给我|请|麻烦|能不能|能|可以)+/, "").trim();
  out = out.replace(/(吗|么)+$/, "").trim();
  return out.replace(/^[\s，。：:、]+|[\s，。、]+$/g, "").trim();
}

/**
 * 提取出的生图提示词是不是只剩一个指代词（「这个」「按照这个」「那张」）：
 * 这类说法本身没有画面内容，指代的是上一条描述或被回复的那条消息。快线拿它
 * 当提示词只会生成莫名其妙的图（实测拿「按照这个」生成出一张游戏广告海报），
 * 应交给聊天模型结合上下文调用 generate_image。
 */
export function isReferentialImagePrompt(prompt) {
  const t = String(prompt || "").replace(/[\s，。、！？!?；;：:]/g, "");
  if (!t || t.length > 6) return false;
  return /^(按照|照着|就按|就照)?(这个|那个|它|这张照片|那张照片|这张图片|那张图片|这张|那张|这幅|那幅|上面那个|刚才那个|前面那个)$/.test(t);
}

/** 构造 /images/generations 请求（纯函数）。 */
export function buildImageGenRequest(provider, prompt) {
  const base = String((provider && provider.baseURL) || "").replace(/\/$/, "");
  const keyProp = "api" + "Key";
  return {
    url: `${base}/images/generations`,
    options: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${(provider && provider[keyProp]) || ""}`,
      },
      body: JSON.stringify({ model: provider && provider.model, prompt, n: 1, size: "1024x1024" }),
    },
  };
}

/**
 * 解析生图返回：优先 b64_json，其次 url（data[0]、顶层 url、images[0] 都认）。
 * @returns {{b64: string} | {url: string} | null}
 */
export function parseImageGenResponse(data) {
  if (!data || typeof data !== "object") return null;
  const item = (Array.isArray(data.data) && data.data[0]) || data;
  if (item && typeof item === "object") {
    if (item.b64_json) return { b64: item.b64_json };
    if (item.url) return { url: item.url };
  }
  if (data.url) return { url: data.url };
  if (Array.isArray(data.images) && data.images[0]) {
    const im = data.images[0];
    if (im && im.url) return { url: im.url };
    if (im && im.b64_json) return { b64: im.b64_json };
  }
  return null;
}

/**
 * 已生成图片记录表（纯内存 LRU）：按 `chatId:msgId` 记住机器人发出的每张生图对应的
 * 提示词与原问题，同时按 `chatId:senderId` 记住该用户最近一次生图。
 * 用于支持：
 * 1) 回复机器人刚生成的图说「我要的是校服狂三」「换成夜景」→ 走改图/重画，不当新照片识图；
 * 2) 直接说「重画」「再来一张」或发 `/ai 重画` → 复用上次提示词重新生成。
 */
export class GeneratedImageStore {
  constructor(maxEntries = 200) {
    this.maxEntries = maxEntries > 0 ? Math.floor(maxEntries) : 200;
    /** @type {Map<string, {prompt: string, originalQuestion: string, model: string, senderId: string, createdAt: number}>} */
    this.byMsg = new Map();
    /** @type {Map<string, {msgId: string|null, prompt: string, originalQuestion: string, model: string, createdAt: number}>} */
    this.lastByUser = new Map();
  }

  record(chatId, msgId, senderId, meta = {}) {
    const prompt = String(meta.prompt || "").trim();
    if (!prompt) return;
    const now = Number.isFinite(meta.createdAt) ? meta.createdAt : Date.now();
    const entry = {
      prompt,
      originalQuestion: String(meta.originalQuestion || "").trim(),
      model: String(meta.model || "").trim(),
      senderId: String(senderId || ""),
      createdAt: now,
    };
    if (msgId !== undefined && msgId !== null && String(msgId) !== "") {
      const k = `${chatId}:${msgId}`;
      if (this.byMsg.has(k)) this.byMsg.delete(k);
      this.byMsg.set(k, entry);
      while (this.byMsg.size > this.maxEntries) {
        const oldest = this.byMsg.keys().next().value;
        this.byMsg.delete(oldest);
      }
    }
    if (senderId !== undefined && senderId !== null && String(senderId) !== "") {
      const uk = `${chatId}:${senderId}`;
      if (this.lastByUser.has(uk)) this.lastByUser.delete(uk);
      this.lastByUser.set(uk, { ...entry, msgId: msgId != null ? String(msgId) : null });
      while (this.lastByUser.size > this.maxEntries) {
        const oldest = this.lastByUser.keys().next().value;
        this.lastByUser.delete(oldest);
      }
    }
  }

  getByMessage(chatId, msgId) {
    if (msgId === undefined || msgId === null || String(msgId) === "") return null;
    return this.byMsg.get(`${chatId}:${msgId}`) || null;
  }

  getLastForUser(chatId, senderId, maxAgeMs = 15 * 60_000, now = Date.now()) {
    if (senderId === undefined || senderId === null || String(senderId) === "") return null;
    const rec = this.lastByUser.get(`${chatId}:${senderId}`);
    if (!rec) return null;
    if (maxAgeMs > 0 && now - rec.createdAt > maxAgeMs) return null;
    return rec;
  }
}

/** 纯重画/再来一张指令（不含额外修改内容）。 */
const REGEN_ONLY_RE =
  /^(帮我|给我|请)?(重画|重新画|重新生成|再画一张|再来一张|再生成一张|换一张|重来|再出一张|重新出图|再画一次|重新来一张|重做一张)[吧呀啊呢！!。.~～]*$/;

export function isImageRegenOnly(question) {
  const q = String(question || "").trim();
  if (!q) return false;
  return REGEN_ONLY_RE.test(q);
}

/** 明确的识图/分析/问答意图（即使回复的是机器人生成的图，也应走识图而非改图）。 */
const VISION_INTENT_RE =
  /(这是谁|这是什么|图里有什么|画的是什么|描述一下|分析一下|识图|看看这张|上面写了|识别一下|提取文字|ocr|翻译一下|解读一下|数一下|有几个)/i;

/** 纯夸奖/闲聊附和（回复生成图时应进普通聊天自然接话，不该重画也不该报错识图不可用）。 */
const CHAT_ACK_RE =
  /^(谢谢|感谢|多谢|不错|好看|很好|太棒了|绝了|喜欢|爱了|真好看|好美|好帅|哈哈+|嘻嘻|可以|牛|赞|厉害|666|ok|好的|收到|行|棒)[！!。.~～呀啊呢啦]*$/i;

/** 改图/纠偏/补充画面要求的特征词。 */
const REFINE_CUE_RE =
  /(我要|想要|要的是|换成|改成|变成|换个|换一|改一下|改一|调整|去掉|不要|别要|加上|加个|增加|减少|多一点|少一点|不够|太暗|太亮|太假|重画|重新|再来|再画|校服|制服|泳装|礼服|和服|女仆|旗袍|汉服|西装|穿搭|衣服|服装|风格|画风|背景|场景|头发|发型|眼睛|表情|姿势|动作|角度|写实|动漫|二次元|油画|水彩|素描|赛博|光影|色调|白天|夜晚|黄昏|全身|半身|特写|近景|远景|竖图|横图|高清|细节|真实|质感|ai味)/i;

export function isVisionIntentOnGeneratedImage(question) {
  const q = String(question || "").trim();
  if (!q) return false;
  return VISION_INTENT_RE.test(q);
}

/** 询问生成图元信息/原因的纯问句（如「你刚才画这张图用的完整提示词是什么?」「为什么是金发？」），应进聊天回答，绝不能触发重画。 */
const META_QUESTION_RE =
  /(提示词|prompt|什么模型|哪个模型|为什么|为啥|怎么画成|怎么会|咋画|是什么[？?]?$|啥意思|是不是画错)/i;

/**
 * 当用户「回复机器人自己刚生成的图片」时，判断这句话是不是在提修改/重画要求。
 * 例如：「我要的是校服狂三」「背景换成樱花树下」「去掉AI味」「重画」。
 * 排除明确的识图提问（「描述一下」「这是谁」）、元信息/原因提问（「提示词是什么」「为什么是金发」）与纯夸奖闲聊（「好看！」「谢谢」）。
 */
export function isImageRefinementRequest(question) {
  const q = String(question || "").trim();
  if (!q) return false;
  if (isVisionIntentOnGeneratedImage(q)) return false;
  if (CHAT_ACK_RE.test(q)) return false;
  if (META_QUESTION_RE.test(q)) return false;
  if (isImageRegenOnly(q)) return true;
  if (REFINE_CUE_RE.test(q)) return true;
  // 问句（以 ？/? 结尾且不含明确改图/重画词）：如「你画的这是谁？」「这图咋这样？」，进聊天不盲目重画。
  if (/[？?]$/.test(q)) return false;
  if (isImageGenRequest(q) || isLooseImageGenRequest(q)) return true;
  // 短句非问句（如直接回「校服狂三」「穿白衬衫」「樱花背景」）：在回复生图的语境下视为直接纠偏。
  if (q.length <= 24 && !/[？?吗呢么]$/.test(q)) return true;
  return false;
}

/** 聊天模型不可用或融合失败时的规则兜底提示词拼接。 */
export function buildMergedImagePrompt(basePrompt, modification) {
  const base = String(basePrompt || "").trim();
  const mod = String(modification || "").trim();
  if (!base) return mod;
  if (!mod) return base;
  return `${base}；调整要求：${mod}`;
}
