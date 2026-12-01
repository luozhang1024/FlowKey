import { describe, expect, it } from "vitest";
import {
  alternateImageModel,
  expectsGeneratedImage,
  modelForTurn,
} from "./imageIntent";

it("offers an available alternative only for a rate-limited image request", () => {
  const models = [
    "gpt-6.1-sol",
    "gpt-image-2",
    "gpt-image-2.5-flare",
    "gpt-image-2.5-sunburst",
  ];
  const message = {
    role: "assistant" as const,
    content: "",
    model: "gpt-image-2.5-sunburst",
    error: "429 Too Many Requests",
  };
  expect(alternateImageModel(message, models, "gpt-6.1-sol")).toBe(
    "gpt-image-2",
  );
  expect(
    alternateImageModel(
      { ...message, error: "connection failed" },
      models,
      "gpt-6.1-sol",
    ),
  ).toBeUndefined();
  expect(
    alternateImageModel(
      { ...message, model: "gpt-6.1-sol" },
      models,
      "gpt-6.1-sol",
    ),
  ).toBeUndefined();
  expect(
    alternateImageModel(message, ["gpt-image-2.5-sunburst"], "gpt-6.1-sol"),
  ).toBeUndefined();
  expect(
    alternateImageModel(
      {
        ...message,
        error: undefined,
        generatedImages: [{ id: "failed", status: "failed", error: "429" }],
      },
      models,
      "gpt-6.1-sol",
    ),
  ).toBe("gpt-image-2");
});

describe("automatic image model routing", () => {
  const models = ["gpt-6.1-sol", "gpt-image-1", "gpt-image-2.5-sunburst"];
  it("routes image requests and follow-ups while preserving the chat choice", () => {
    expect(
      modelForTurn(
        "gpt-6.1-sol",
        models,
        "根据这个文档和图片风格，生成一个开始界面",
      ),
    ).toBe("gpt-image-2.5-sunburst");
    expect(
      modelForTurn("gpt-6.1-sol", models, "换成小猫", [
        {
          role: "assistant",
          content: "已生成",
          generatedImages: [
            { id: "image", status: "completed", imageId: "saved" },
          ],
        },
      ]),
    ).toBe("gpt-image-2.5-sunburst");
    expect(modelForTurn("gpt-6.1-sol", models, "解释这张图片")).toBe(
      "gpt-6.1-sol",
    );
    expect(modelForTurn("gpt-6.1-sol", models, "继续写代码")).toBe(
      "gpt-6.1-sol",
    );
  });
  it("respects explicit image model choices and only uses available models", () => {
    expect(modelForTurn("gpt-image-1", models, "画一只猫")).toBe("gpt-image-1");
    expect(modelForTurn("gpt-6.1-sol", ["gpt-6.1-sol"], "画一只猫")).toBe(
      "gpt-6.1-sol",
    );
  });
});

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
