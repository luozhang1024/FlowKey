import { describe, expect, it } from "vitest";
import { expectsGeneratedImage } from "./imageIntent";

describe("image placeholder intent", () => {
  it.each([
    "生成小猫的了，简笔画",
    "帮我生成一张小狗图片",
    "画一只猫",
    "给我画个小狗",
    "来一张简笔画",
    "帮我做个头像",
    "draw a picture of a dog",
  ])("reserves a card immediately for %s", (text) => {
    expect(expectsGeneratedImage(text)).toBe(true);
  });
  it("recognizes short changes to an earlier generated picture", () => {
    expect(
      expectsGeneratedImage("换成小猫", [
        {
          role: "assistant",
          content: "已生成",
          generatedImages: [
            { id: "image", status: "completed", imageId: "saved" },
          ],
        },
      ]),
    ).toBe(true);
    expect(
      expectsGeneratedImage("再生成一个", [
        { role: "user", content: "帮我画一张图片" },
      ]),
    ).toBe(true);
  });
  it.each([
    "生成两页PPT",
    "帮我画流程图的代码",
    "生成代码",
    "这张图片里有什么",
    "读取照片",
    "解释这幅画",
  ])("does not reserve images for %s", (text) => {
    expect(expectsGeneratedImage(text)).toBe(false);
  });
});
