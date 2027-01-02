const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..", "frontend");
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 8081);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon"
};

function serve(req, res) {
  let requestPath;
  try {
    requestPath = decodeURIComponent((req.url || "/").split("?")[0]);
  } catch {
    res.writeHead(400).end("Bad request");
    return;
  }
  // 只提供合约接口和已锁定的浏览器库，避免四端重复维护 ABI。
  res.setHeader("Cache-Control", "no-store");
  if (requestPath === "/order-abi.js") {
    const orderArtifact = path.resolve(__dirname, "../artifacts/contracts/OrderContract.sol/OrderContract.json");
    const registryArtifact = path.resolve(__dirname, "../artifacts/contracts/MerchantRegistry.sol/MerchantRegistry.json");
    const riderRegistryArtifact = path.resolve(__dirname, "../artifacts/contracts/RiderRegistry.sol/RiderRegistry.json");
    const reputationArtifact = path.resolve(__dirname, "../artifacts/contracts/ReputationRegistry.sol/ReputationRegistry.json");
    const vaultArtifact = path.resolve(__dirname, "../artifacts/contracts/DeliveryVault.sol/DeliveryVault.json");
    try {
      const orderAbi = JSON.parse(fs.readFileSync(orderArtifact, "utf8")).abi;
      const registryAbi = fs.existsSync(registryArtifact)
        ? JSON.parse(fs.readFileSync(registryArtifact, "utf8")).abi
        : [];
      const riderRegistryAbi = fs.existsSync(riderRegistryArtifact)
        ? JSON.parse(fs.readFileSync(riderRegistryArtifact, "utf8")).abi
        : [];
      const reputationAbi = fs.existsSync(reputationArtifact)
        ? JSON.parse(fs.readFileSync(reputationArtifact, "utf8")).abi
        : [];
      const vaultAbi = fs.existsSync(vaultArtifact)
        ? JSON.parse(fs.readFileSync(vaultArtifact, "utf8")).abi
        : [];
      res.writeHead(200, { "Content-Type": types[".js"] });
      res.end(`window.ORDER_ABI = ${JSON.stringify(orderAbi)};\nwindow.REGISTRY_ABI = ${JSON.stringify(registryAbi)};\nwindow.RIDER_REGISTRY_ABI = ${JSON.stringify(riderRegistryAbi)};\nwindow.REPUTATION_ABI = ${JSON.stringify(reputationAbi)};\nwindow.VAULT_ABI = ${JSON.stringify(vaultAbi)};`);
    } catch {
      res.writeHead(503).end("Run npx hardhat compile first");
    }
    return;
  }
  if (requestPath === "/ethers.umd.min.js") {
    const bundle = path.resolve(path.dirname(require.resolve("ethers")), "../dist/ethers.umd.min.js");
    fs.readFile(bundle, (error, data) => {
      if (error) return res.writeHead(503).end("Run npm ci first");
      res.writeHead(200, { "Content-Type": types[".js"] }).end(data);
    });
    return;
  }
  const relativePath = requestPath === "/" ? "index.html" : requestPath.replace(/^\/+/, "");
  const filePath = path.resolve(root, relativePath);

  if (!filePath.startsWith(root + path.sep) && filePath !== root) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(error.code === "ENOENT" ? 404 : 500).end(error.code === "ENOENT" ? "Not found" : "Server error");
      return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(filePath).toLowerCase()] || "application/octet-stream" });
    res.end(content);
  });
}

function createServer() {
  return http.createServer(serve);
}

module.exports = { createServer };
if (require.main === module) {
  createServer().listen(port, host, () => {
    console.log(`🌐 前端服务已启动 http://${host}:${port}/`);
  });
}
