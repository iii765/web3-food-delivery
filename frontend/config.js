// 共享前端配置：本地部署脚本会自动更新 local.contractAddress。
const foodConfig = {
  networks: {
    "31337": {
      chainId: 31337,
      chainIdHex: "0x7a69",
      name: "Hardhat Local",
      rpc: "http://127.0.0.1:8545",
      currency: "ETH",
      explorer: null,
      contractAddress: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
      registryAddress: null,
      reputationAddress: null,
      vaultAddress: null,
      tokens: []
    },
    "10143": {
      chainId: 10143,
      chainIdHex: "0x279f",
      name: "Monad Testnet",
      rpc: "https://testnet-rpc.monad.xyz",
      currency: "MON",
      explorer: "https://testnet.monadexplorer.com",
      contractAddress: "0x200aC08Dc70453fDEafC5f3c17b31B1E09783149",
      registryAddress: null,
      reputationAddress: null,
      vaultAddress: null,
      tokens: []
    }
  }
};

if (typeof module !== "undefined") module.exports = foodConfig;
else window.WEB3_FOOD_CONFIG = foodConfig;
