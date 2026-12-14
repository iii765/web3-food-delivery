// 切换网络时重新初始化整个页面，避免旧链上的轮询、订单或签名者被复用。
const orderUI = (() => {
  const networks = window.WEB3_FOOD_CONFIG.networks;
  const chain = new URLSearchParams(location.search).get("chain");
  const network = Object.hasOwn(networks, chain) ? networks[chain] : networks["31337"];

  function bindNetworks() {
    for (const button of document.querySelectorAll("[data-chainid]")) {
      const id = button.dataset.chainid;
      button.classList.toggle("active", id === String(network.chainId));
      button.addEventListener("click", () => {
        if (id !== String(network.chainId)) location.search = "?chain=" + id;
      });
    }
    for (const link of document.querySelectorAll(".bottom-nav a")) {
      link.search = "?chain=" + network.chainId;
    }
  }

  async function checkContract(contract) {
    try {
      const [merchant, rider] = await Promise.all([contract.MERCHANT_SHARE(), contract.RIDER_SHARE()]);
      if (merchant === 90n && rider === 90n) return;
    } catch (error) {
      if (!["BAD_DATA", "CALL_EXCEPTION"].includes(error.code)) throw error;
    }
    throw new Error("当前地址没有兼容的分账合约，请核对部署版本和网络。");
  }

  async function connect(abi) {
    const wallet = window.ethereum;
    if (!wallet) throw new Error("请安装 MetaMask 浏览器插件");
    if (!abi) throw new Error("缺少合约接口，请先执行 npx hardhat compile 并刷新页面。");
    await wallet.request({ method: "eth_requestAccounts" });
    if (Number(await wallet.request({ method: "eth_chainId" })) !== network.chainId) {
      try {
        await wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId: network.chainIdHex }] });
      } catch (error) {
        if (error.code !== 4902) throw error;
        await wallet.request({ method: "wallet_addEthereumChain", params: [{
          chainId: network.chainIdHex, chainName: network.name, rpcUrls: [network.rpc],
          nativeCurrency: { name: network.currency, symbol: network.currency, decimals: 18 },
          ...(network.explorer ? { blockExplorerUrls: [network.explorer] } : {}),
        }] });
      }
    }
    const provider = new ethers.BrowserProvider(wallet);
    if ((await provider.getNetwork()).chainId !== BigInt(network.chainId)) {
      throw new Error("钱包网络与所选网络不一致，请切换网络后重试。");
    }
    const signer = await provider.getSigner();
    const contract = new ethers.Contract(network.contractAddress, abi, signer);
    await checkContract(contract);
    wallet.on("accountsChanged", () => location.reload());
    wallet.on("chainChanged", () => location.reload());
    return { contract, account: signer.address.toLowerCase() };
  }

  // 备注是公开的自由文本，只能作为文本插入订单卡片。
  function note(value) {
    const span = document.createElement("span");
    span.textContent = value || "(无)";
    return span.innerHTML;
  }

  function customerPage(ids, page, pageSize) {
    const end = ids.length - page * pageSize;
    if (end <= 0) return [];
    // ethers 的 Result 及其 slice 都是只读数组，只复制本页后再倒序。
    return [...ids.slice(Math.max(0, end - pageSize), end)].reverse();
  }

  return { network, bindNetworks, checkContract, connect, note, customerPage };
})();
