export function quotaFor(amount, ratio) {
  const decimal = (value, places) => {
    const text = String(value).trim();
    if (!new RegExp(`^\\d+(?:\\.\\d{1,${places}})?$`).test(text))
      throw new Error("请输入有效金额（最多两位小数）与倍率（最多四位小数）。");
    const [whole, fraction = ""] = text.split(".");
    return (
      BigInt(whole) * 10n ** BigInt(places) +
      BigInt(fraction.padEnd(places, "0"))
    );
  };
  const a = decimal(amount, 2),
    r = decimal(ratio, 4);
  if (a <= 0n || a > 100000000n || r <= 0n || r > 1000000n)
    throw new Error(
      "金额须大于 0 且不超过 1000000，倍率须大于 0 且不超过 100。",
    );
  const product = a * r;
  const fraction = String(product % 1000000n)
    .padStart(6, "0")
    .replace(/0+$/, "");
  return String(product / 1000000n) + (fraction ? `.${fraction}` : "");
}

export function encodeCard(value) {
  const key = String(value).trim();
  if (!/^sk-[A-Za-z0-9_-]{8,4093}$/.test(key) || /[*•…]/.test(key))
    throw new Error(
      "剪贴板中没有完整 API 密钥。请在站点复制目标密钥后重试，不能使用带星号的掩码。",
    );
  return (
    "augenstern-" +
    [...key]
      .map((c) => {
        const n = c.charCodeAt(0);
        return n >= 97 && n <= 122
          ? String.fromCharCode(219 - n)
          : n >= 65 && n <= 90
            ? String.fromCharCode(155 - n)
            : c;
      })
      .join("")
  );
}
