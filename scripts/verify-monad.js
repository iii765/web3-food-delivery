const { ethers } = require("ethers");
const fs = require("node:fs");
const path = require("node:path");
const { networks } = require("../frontend/config");
const { runOrder } = require("./run-order");

const testnet = networks["10143"];
const food = ethers.parseEther("0.0009");
const delivery = ethers.parseEther("0.0001");
const stake = ethers.parseEther("0.01");

// 只向终端输出明确选择的公开信息，不打印 RPC 请求、签名数据或环境变量。
class CheckError extends Error {}
function check(ok, message) {
  if (!ok) throw new CheckError(message);
}

function cleanEnv(value) {
  return String(value ?? "").trim().replace(/^(['"])(.*)\1$/, "$2").trim();
}

async function verifyDeployment(provider, chainId, address, hash, artifact) {
  const network = await provider.getNetwork();
  check(network.chainId === chainId, "网络 ID 不匹配");
  check(ethers.isAddress(address) && ethers.isHexString(hash, 32), "请提供部署地址和部署交易哈希");
  const code = await provider.getCode(address);
  check(code === artifact.deployedBytecode, "部署代码与当前编译结果不一致");
  const receipt = await provider.getTransactionReceipt(hash);
  check(receipt?.status === 1 && receipt.contractAddress?.toLowerCase() === address.toLowerCase(),
    "部署回执与地址不符");
  const contract = new ethers.Contract(address, artifact.abi, provider);
  check(await contract.riderStake() === stake, "质押金额与本次演练预期不符");
  check(await contract.deliveryTimeout() === 7200n, "配送时限与部署参数不符");
  return { contract, receipt };
}

async function verifySigners(signers) {
  check(new Set(signers.map(s => s.address)).size === 3, "顾客、商家、骑手须使用不同账户");
  const provider = signers[0].provider;
  const fees = await provider.getFeeData();
  const price = fees.maxFeePerGas ?? fees.gasPrice;
  check(price > 0n, "无法预估 gas 价格");
  // 预留交易费，实际开销以回执为准。先检查三方，再发送第一笔订单交易。
  const reserves = [food + delivery + price * 1500000n, price * 500000n, stake + price * 1000000n];
  for (const [i, signer] of signers.entries()) {
    const balance = await provider.getBalance(signer.address);
    check(balance >= reserves[i], ["顾客", "商家", "骑手"][i] + "余额不足以覆盖本金及预留 gas");
  }
}

async function run(mode) {
  check(["--local", "--check", "--send"].includes(mode), "请选择 --local、--check 或 --send");
  const local = mode === "--local";
  const artifact = require("../artifacts/contracts/OrderContract.sol/OrderContract.json");
  let provider, address, hash, signers;
  if (local) {
    process.env.HARDHAT_NETWORK = "hardhat";
    const hre = require("hardhat");
    provider = hre.ethers.provider;
    check(hre.network.name === "hardhat" && (await provider.getNetwork()).chainId === 31337n,
      "演练仅能在内存链运行");
    const instance = await hre.ethers.deployContract("OrderContract", [7200]);
    await instance.waitForDeployment();
    address = await instance.getAddress();
    hash = instance.deploymentTransaction().hash;
    const [funder] = await hre.ethers.getSigners();
    signers = [];
    for (let i = 0; i < 3; i++) {
      const wallet = ethers.Wallet.createRandom().connect(provider);
      await (await funder.sendTransaction({ to: wallet.address, value: ethers.parseEther("1") })).wait();
      signers.push(wallet);
    }
  } else {
    require("dotenv").config({ quiet: true });
    address = cleanEnv(process.env.MONAD_ORDER_ADDRESS);
    hash = cleanEnv(process.env.MONAD_DEPLOY_TX);
    check(ethers.isAddress(address) && ethers.isHexString(hash, 32), "缺少 MONAD_ORDER_ADDRESS 或 MONAD_DEPLOY_TX");
    check(ethers.getAddress(address) === ethers.getAddress(testnet.contractAddress), "请先核对前端配置的测试网地址");
    if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) {
      ethers.FetchRequest.registerGetUrl(async req => {
        const headers = { "content-type": "application/json" };
        for (let attempt = 0; ; attempt++) {
          try {
            const resp = await fetch(req.url, {
              method: req.method || "POST",
              headers,
              body: req.body ? Buffer.from(req.body) : undefined,
            });
            const respHeaders = {};
            resp.headers.forEach((v, k) => { respHeaders[k.toLowerCase()] = v; });
            return {
              statusCode: resp.status,
              statusMessage: resp.statusText,
              headers: respHeaders,
              body: new Uint8Array(await resp.arrayBuffer()),
            };
          } catch (error) {
            const code = error?.cause?.code || error?.code;
            if (attempt >= 3 || !["ECONNRESET", "UND_ERR_CONNECT_TIMEOUT"].includes(code)) throw error;
            await new Promise(resolve => setTimeout(resolve, 800));
          }
        }
      });
    }
    provider = new ethers.JsonRpcProvider(cleanEnv(process.env.MONAD_RPC_URL) || testnet.rpc, 10143,
      { batchMaxCount: 1, cacheTimeout: -1 });
  }

  try {
    const chainId = local ? 31337n : 10143n;
    const { contract, receipt } = await verifyDeployment(provider, chainId, address, hash, artifact);
    console.log("部署核对通过", chainId.toString(), address);
    if (mode === "--check") return;
    if (!local) {
      signers = ["MONAD_CUSTOMER_KEY", "MONAD_MERCHANT_KEY", "MONAD_RIDER_KEY"].map(name => {
        const key = cleanEnv(process.env[name]);
        check(ethers.isHexString(key, 32), name + " 缺失或格式不正确");
        return new ethers.Wallet(key, provider);
      });
    }
    await verifySigners(signers);
    const folder = path.join(__dirname, "../artifacts/t6");
    fs.mkdirSync(folder, { recursive: true });
    const report = path.join(folder, (local ? "local-" : "monad-") + Date.now() + ".md");
    fs.writeFileSync(report, local ? "# 本地演练（非测试网）\n" : "# Monad 测试网核对\n", { flag: "wx" });
    console.log("记录文件", report);
    const record = line => {
      console.log(line);
      const text = local ? line : line.replace(/0x[a-fA-F0-9]{64}/g, tx => `[${tx}](${testnet.explorer}/tx/${tx})`);
      fs.appendFileSync(report, "\n- " + text + "\n");
    };
    record(new Date().toISOString() + " · chainId " + chainId);
    record(local ? address : `[${address}](${testnet.explorer}/address/${address})`);
    record(`部署 ${hash} · 区块 ${receipt.blockNumber} · gas ${receipt.gasUsed}`);
    await runOrder(contract, signers, food, delivery, stake, record);
  } finally {
    if (!local) provider.destroy();
  }
}

module.exports = { run, verifyDeployment, verifySigners, cleanEnv };
if (require.main === module) {
  run(process.argv[2]).catch(error => {
    console.error(error instanceof CheckError ? error.message :
      "核验未完成。请先检查已记录的交易及余额，勿直接重复发送。");
    process.exitCode = 1;
  });
}
