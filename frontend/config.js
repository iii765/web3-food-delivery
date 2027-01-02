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
      riderRegistryAddress: null,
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
      contractAddress: "0x71003977FBb2AE4E50dd6c3Ae3dA8C6737881F3F",
      registryAddress: "0xd05e67893B927366D5b1b943ad089dEA33C1395F",
      riderRegistryAddress: "0xd7C295DBc8568526c435B0f0a5460419D7728830",
      reputationAddress: "0x60D07e6f53aBD6473907ef5B50A035039210e261",
      vaultAddress: "0xef2f922538dE73f94c29a216e31E7FB5c8Ff8eea",
      tokens: []
    }
  }
};

if (typeof module !== "undefined") module.exports = foodConfig;
else window.WEB3_FOOD_CONFIG = foodConfig;
