import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";

const filename = new URL("../.dev.vars", import.meta.url);
const secret = () => randomBytes(32).toString("hex");
try {
  await writeFile(
    filename,
    `ADMIN_PASSWORD=${secret()}\nSESSION_SECRET=${secret()}\nINVENTORY_KEY=${secret()}\nTEST_PAYMENT_SECRET=${secret()}\n`,
    { flag: "wx", mode: 0o600 },
  );
  console.log(
    "已生成本机 .dev.vars。请在本机打开文件查看管理密码；不要分享或提交此文件。",
  );
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.log(".dev.vars 已存在，已保留原有密码和加密密钥。");
}
