// 生图纯逻辑的单元测试：触发判定、prompt 提取、请求构造、结果解析。

import test from "node:test";
import assert from "node:assert/strict";
import {
  isImageGenRequest,
  isLooseImageGenRequest,
  extractImagePrompt,
  isReferentialImagePrompt,
  buildImageGenRequest,
  parseImageGenResponse,
  GeneratedImageStore,
  isImageRegenOnly,
  isImageRefinementRequest,
  isVisionIntentOnGeneratedImage,
  buildMergedImagePrompt,
} from "../src/imagegen.js";

const keyProp = "api" + "Key";

test("isImageGenRequest 命中生图说法，不命中普通问题", () => {
  assert.equal(isImageGenRequest("画一张 一只猫"), true);
  assert.equal(isImageGenRequest("帮我生成一张壁纸"), true);
  assert.equal(isImageGenRequest("这幅画是谁画的"), false);
  assert.equal(isImageGenRequest("今天吃什么"), false);
});

test("isImageGenRequest 真生图说法保持命中（K062-16 正例）", () => {
  const yes = [
    "画一张 一只猫",
    "帮我画个 戴帽子的柴犬",
    "帮我生成一张壁纸",
    "做个头像",
    "设计一张海报",
    "来一张 猫的图片",
    "给我画幅山水",
    "画只猫",
    "能画一只猫吗",
    "生成一张图",
    "帮我做图",
    "画一张图",
    "生成一幅山水画",
  ];
  for (const q of yes) assert.equal(isImageGenRequest(q), true, `应命中：${q}`);
});

test("isImageGenRequest 动词后没有图像名词时不误触发（K062-16 反例）", () => {
  const no = [
    "请生成一个 Python 函数",
    "请设计一个登录页面",
    "来一个笑话",
    "生成一张表格",
    "生成一段代码",
    "生成一个函数",
    "做个自我介绍",
    "来一首歌",
    "这幅画是谁画的",
    "今天吃什么",
  ];
  for (const q of no) assert.equal(isImageGenRequest(q), false, `不应命中：${q}`);
});

test("extractImagePrompt 新判定下剥离结果正确（K062-16）", () => {
  assert.equal(extractImagePrompt("帮我生成一张壁纸"), "");
  assert.equal(extractImagePrompt("做个头像"), "");
  assert.equal(extractImagePrompt("来一张 猫的图片"), "猫的图片");
  assert.equal(extractImagePrompt("给我画幅山水"), "山水");
  assert.equal(extractImagePrompt("能画一只猫吗"), "猫");
  assert.equal(extractImagePrompt("生成一幅山水画"), "山水画");
});

test("extractImagePrompt 剥掉触发词留下画面描述", () => {
  assert.equal(extractImagePrompt("画一张 一只猫"), "一只猫");
  assert.equal(extractImagePrompt("帮我画个 戴帽子的柴犬"), "戴帽子的柴犬");
  assert.equal(extractImagePrompt("画一张"), "");
});

test("buildImageGenRequest 构造 /images/generations 请求", () => {
  const req = buildImageGenRequest({ baseURL: "https://img.example/v1/", [keyProp]: "k-1", model: "img-m" }, "一只猫");
  assert.equal(req.url, "https://img.example/v1/images/generations");
  assert.equal(req.options.headers.Authorization, "Bearer k-1");
  const body = JSON.parse(req.options.body);
  assert.equal(body.model, "img-m");
  assert.equal(body.prompt, "一只猫");
  assert.equal(body.size, "1024x1024");
});

test("parseImageGenResponse 认 b64/url/顶层 url/images 数组，都没有返回 null", () => {
  assert.deepEqual(parseImageGenResponse({ data: [{ b64_json: "AAAA" }] }), { b64: "AAAA" });
  assert.deepEqual(parseImageGenResponse({ data: [{ url: "https://x.example/a.png" }] }), { url: "https://x.example/a.png" });
  assert.deepEqual(parseImageGenResponse({ url: "https://x.example/b.png" }), { url: "https://x.example/b.png" });
  assert.deepEqual(parseImageGenResponse({ images: [{ url: "https://x.example/c.png" }] }), { url: "https://x.example/c.png" });
  assert.equal(parseImageGenResponse({ data: [] }), null);
  assert.equal(parseImageGenResponse(null), null);
});

test("v0.9.22 「生产一张…实景照」也算生图，生产+非图像宾语不误触发", () => {
assert.equal(isImageGenRequest("生产一张东方明珠的实景照，真实"), true);
assert.equal(extractImagePrompt("生产一张东方明珠的实景照，真实"), "东方明珠的实景照，真实");
assert.equal(isImageGenRequest("生产一个函数"), false);
assert.equal(isImageGenRequest("生产线怎么升级"), false);
});

test("0.1.2 isReferentialImagePrompt：只剩指代词算指代，带真实内容的 不算", () => {
assert.equal(isReferentialImagePrompt(extractImagePrompt("按照这个生成图片")), true);
assert.equal(isReferentialImagePrompt("这个"), true);
assert.equal(isReferentialImagePrompt("那张"), true);
assert.equal(isReferentialImagePrompt("刚才那个"), true);
assert.equal(isReferentialImagePrompt("一只猫"), false);
assert.equal(isReferentialImagePrompt("这个风格的猫"), false);
assert.equal(isReferentialImagePrompt(""), false);
});

test("0.1.3 isReferentialImagePrompt：「按照这张照片」也算指代", () => {
assert.equal(isReferentialImagePrompt(extractImagePrompt("按照这张照片生成一个照片")), true);
assert.equal(isReferentialImagePrompt("这张照片"), true);
assert.equal(isReferentialImagePrompt("这张照片里的猫"), false);
});

test("0.1.6 isLooseImageGenRequest：带图语境放宽，动词隔字接图像名词也算生图", () => {
  // 本次事故原话：严格判定为 false，宽松判定必须救回来
  assert.equal(isImageGenRequest("已大肥鱼的形象，生成同样的图片"), false);
  assert.equal(isLooseImageGenRequest("已大肥鱼的形象，生成同样的图片"), true);
  assert.equal(isLooseImageGenRequest("生成同样的图片"), true);
  assert.equal(isLooseImageGenRequest("帮我生成类似的图"), true);
  // 严格判定命中的，宽松必然命中
  assert.equal(isLooseImageGenRequest("生成一张猫的图片"), true);
  assert.equal(isLooseImageGenRequest("画图"), true);
  // 只是问图里画了什么：名词在动词之前，不算生图
  assert.equal(isLooseImageGenRequest("这张图画的是什么"), false);
  assert.equal(isLooseImageGenRequest("这张照片里的人是谁"), false);
  // 名词离动词远也算（2026-11-27 私聊实测原话）
  assert.equal(isLooseImageGenRequest("生成把肥鱼的改成另一种风格的图片"), true);
  // 对象是文字时不误伤：图片只是修饰语
  assert.equal(isLooseImageGenRequest("生成一张图片说明"), false);
  assert.equal(isLooseImageGenRequest("生成这张图片的文字版"), false);
  assert.equal(isLooseImageGenRequest("生成这张图片的说明"), false);
  assert.equal(isLooseImageGenRequest(""), false);
});

test("GeneratedImageStore：按消息 ID 与用户记录生图并支持 LRU 与过期", () => {
  const s = new GeneratedImageStore(2);
  s.record("-100", 501, "111", { prompt: "狂三的照片", createdAt: 1000 });
  s.record("-100", 502, "222", { prompt: "校服狂三", createdAt: 2000 });
  assert.equal(s.getByMessage("-100", 501).prompt, "狂三的照片");
  assert.equal(s.getLastForUser("-100", "111", 5000, 3000).prompt, "狂三的照片");
  assert.equal(s.getLastForUser("-100", "111", 1000, 3000), null);
  s.record("-100", 503, "333", { prompt: "樱花背景", createdAt: 3000 });
  assert.equal(s.getByMessage("-100", 501), null);
  assert.equal(s.getByMessage("-100", 503).prompt, "樱花背景");
});

test("isImageRegenOnly / isImageRefinementRequest：回复生成图时准确区分改图、重画、识图与夸奖", () => {
  assert.equal(isImageRegenOnly("重画"), true);
  assert.equal(isImageRegenOnly("再来一张吧"), true);
  assert.equal(isImageRegenOnly("我要的是校服狂三"), false);

  // 真实截图事故原话：回复机器人生成的狂三图说「我要的是校服狂三」
  assert.equal(isImageRefinementRequest("我要的是校服狂三"), true);
  assert.equal(isImageRefinementRequest("背景换成樱花树下"), true);
  assert.equal(isImageRefinementRequest("去掉AI味，真实一点"), true);
  assert.equal(isImageRefinementRequest("校服狂三"), true);
  assert.equal(isImageRefinementRequest("重画"), true);

  // 纯识图提问应走识图，不误判为改图
  assert.equal(isImageRefinementRequest("这是谁"), false);
  assert.equal(isImageRefinementRequest("描述一下这张图里的细节"), false);
  assert.equal(isVisionIntentOnGeneratedImage("图里有什么"), true);

  // 纯夸奖/评价闲聊不应重画也不应走识图（含真实截图原话「这个是真好看」）
  assert.equal(isImageRefinementRequest("好看！"), false);
  assert.equal(isImageRefinementRequest("谢谢"), false);
  assert.equal(isImageRefinementRequest("这个是真好看"), false);
  assert.equal(isImageRefinementRequest("终于画对了"), false);
  assert.equal(isVisionIntentOnGeneratedImage("好看！"), false);

  // 询问提示词/模型/原因的问句（真实截图原话）：绝不能误触发再次生图
  assert.equal(isImageRefinementRequest("你刚才画这张图用的完整提示词是什么?"), false);
  assert.equal(isImageRefinementRequest("为什么画成金发了？"), false);
  assert.equal(isImageRefinementRequest("用的什么模型画的"), false);
});

test("buildMergedImagePrompt：兜底拼接原提示词与修改意见", () => {
  assert.equal(buildMergedImagePrompt("狂三照片", "换成校服"), "狂三照片；调整要求：换成校服");
  assert.equal(buildMergedImagePrompt("", "换成校服"), "换成校服");
});
