const path = require("node:path");
const { createApp } = require("./app");

const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 8081);
const dataDir = process.env.DATA_DIR || path.resolve(__dirname, "..", "data");

const { server } = createApp({
  dbPath: path.join(dataDir, "app.sqlite"),
  uploadsDir: path.join(dataDir, "uploads"),
  frontendDir: path.resolve(__dirname, "..", "frontend"),
});

server.listen(port, host, () => {
  console.log(`Web3 外卖全栈服务已启动 http://${host}:${port}/`);
  console.log(`SQLite 数据目录: ${dataDir}`);
  console.log(`演示账号（密码均为 123456）: 顾客 user1 | 商家 sichuan / burger / tea | 骑手 rider1 | 管理 admin`);
});
