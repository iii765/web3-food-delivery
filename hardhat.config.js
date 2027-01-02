require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

function cleanEnv(value) {
  return String(value ?? "").trim().replace(/^(['"])(.*)\1$/, "$2").trim();
}

const monadRpcUrl = cleanEnv(process.env.MONAD_RPC_URL);
const privateKey = cleanEnv(process.env.PRIVATE_KEY);
const etherscanApiKey = cleanEnv(process.env.ETHERSCAN_API_KEY);
const sourcifyApiUrl = cleanEnv(process.env.SOURCIFY_API_URL) || "https://sourcify-api-monad.blockvision.org";
const sourcifyBrowserUrl = cleanEnv(process.env.SOURCIFY_BROWSER_URL) || "https://testnet.monadvision.com";

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    // 订单新增期限和争议字段，原生成器编译公开 getter 会超出栈深限制。
    settings: { viaIR: true, optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    localhost: {
      url: "http://127.0.0.1:8545",
    },
    monadTestnet: {
      url: monadRpcUrl || "https://testnet-rpc.monad.xyz",
      chainId: 10143,
      accounts: privateKey ? [privateKey] : [],
    },
  },
  etherscan: {
    enabled: Boolean(etherscanApiKey),
    apiKey: etherscanApiKey,
  },
  sourcify: {
    enabled: true,
    apiUrl: sourcifyApiUrl,
    browserUrl: sourcifyBrowserUrl,
  },
};
