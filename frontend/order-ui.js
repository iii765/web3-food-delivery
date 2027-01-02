// 切换网络时重新初始化整个页面，避免旧链上的轮询、订单或签名者被复用。
const orderUI = (() => {
  const networks = window.WEB3_FOOD_CONFIG.networks;
  const chain = new URLSearchParams(location.search).get("chain");
  const isLocalHost = !location.hostname || location.hostname === "127.0.0.1" || location.hostname === "localhost";
  const defaultChain = isLocalHost ? "31337" : "10143";
  const network = Object.hasOwn(networks, chain) ? networks[chain] : networks[defaultChain];

  function bindNetworks() {
    for (const button of document.querySelectorAll("[data-chainid]")) {
      const id = button.dataset.chainid;
      button.classList.toggle("active", id === String(network.chainId));
      button.addEventListener("click", () => {
        if (id !== String(network.chainId)) {
          const qs = new URLSearchParams(location.search);
          qs.set("chain", id);
          location.search = "?" + qs.toString();
        }
      });
    }
    for (const link of document.querySelectorAll(".bottom-nav a, .top-nav a, a.brand-home, a[data-chain-link]")) {
      const qs = new URLSearchParams(link.search);
      qs.set("chain", String(network.chainId));
      link.search = "?" + qs.toString();
    }
  }

  const ERC20_ABI = [
    "function approve(address spender, uint256 value) external returns (bool)",
    "function allowance(address owner, address spender) external view returns (uint256)",
    "function balanceOf(address account) external view returns (uint256)",
    "function decimals() external view returns (uint8)",
    "function symbol() external view returns (string)"
  ];

  function formatAsset(amount, tokenAddress) {
    const zero = "0x0000000000000000000000000000000000000000";
    const fmt = (value, decimals) => {
      if (typeof ethers !== "undefined" && ethers.formatUnits) {
        return ethers.formatUnits(value, decimals);
      }
      return String(value);
    };
    const addr = String(tokenAddress || zero).toLowerCase();
    if (addr === zero) {
      return `${fmt(amount, 18)} ${network.currency}`;
    }
    const found = (network.tokens || []).find(t => String(t.address).toLowerCase() === addr);
    if (found) {
      return `${fmt(amount, Number(found.decimals ?? 18))} ${found.symbol || "ERC20"}`;
    }
    return `${fmt(amount, 18)} ERC20`;
  }

  async function checkContract(contract) {
    const zero = "0x0000000000000000000000000000000000000000";
    try {
      const [merchant, rider] = await Promise.all([contract.MERCHANT_SHARE(), contract.RIDER_SHARE()]);
      if (merchant === 90n && rider === 90n && await contract.RECEIPT_WINDOW() === 86400n &&
          await contract.disputeGracePeriod() === 259200n && await contract.riderStake() > 0n &&
          (await contract.getAvailableOrders(0, 0)).length === 0 &&
          await contract.pendingWithdrawals(zero) === 0n &&
          (await contract.getCustomerOrdersPage(zero, 0, 0)).length === 0 &&
          await contract.acceptTimeout() > 0n &&
          await contract.allowedTokens(zero) === false) return;
    } catch (error) {
      if (!["BAD_DATA", "CALL_EXCEPTION"].includes(error.code)) throw error;
    }
    throw new Error("当前地址没有兼容的分账合约，请核对部署版本和网络。");
  }

  let listenersBound = false;
  let actionsBound = false;
  let actionContext = null;

  async function connect(abi, options = {}) {
    const wallet = window.ethereum;
    if (!wallet) throw new Error("请安装 MetaMask 浏览器插件");
    if (!abi) throw new Error("缺少合约接口，请先执行 npx hardhat compile 并刷新页面。");
    if (options.selectAccount) {
      await wallet.request({
        method: "wallet_requestPermissions",
        params: [{ eth_accounts: {} }],
      });
    }
    const accounts = await wallet.request({ method: "eth_requestAccounts" });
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
    // 本地链即时出块。成交后要以新块查询队列，不能复用上次轮询的区块。
    const provider = new ethers.BrowserProvider(wallet, undefined, { cacheTimeout: -1 });
    if ((await provider.getNetwork()).chainId !== BigInt(network.chainId)) {
      throw new Error("钱包网络与所选网络不一致，请切换网络后重试。");
    }
    const signer = accounts && accounts[0] ? await provider.getSigner(accounts[0]) : await provider.getSigner();
    const contract = new ethers.Contract(network.contractAddress, abi, signer);
    await checkContract(contract);
    if (!listenersBound) {
      listenersBound = true;
      wallet.on("accountsChanged", () => location.reload());
      wallet.on("chainChanged", () => location.reload());
    }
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

  async function chainTime(contract) {
    return BigInt((await contract.runner.provider.getBlock('latest')).timestamp);
  }

  function actions(order, now, role) {
    const status = Number(order.status);
    const button = (method, label) =>
      `<button class="btn btn-sm btn-outline" data-action="${method}" data-order="${order.id}">${label}</button>`;
    const date = timestamp => new Date(Number(timestamp) * 1000).toLocaleString('zh-CN');
    if (status === 6) {
      const until = order.disputedAt + 72n * 3600n;
      const info = `<div class="order-meta">争议原因 · ${note(order.disputeReason)}<br>裁决截止 ${date(until)}</div>`;
      if (now <= until) return info + button('submitEvidence', '提交证据引用');
      return info + (role === 'customer' ? button('claimStaleDispute', '仲裁超时退款') : '已过仲裁期，等待顾客退款');
    }
    if (status > 3) return '';
    const delivered = status === 3;
    const pending = status === 0;
    const deadline = delivered ? order.deliveredAt + 86400n : (pending ? order.acceptDeadline : order.deliveryDeadline);
    const label = delivered ? '申诉截止' : (pending ? '接单截止' : '送达截止');
    let html = `<div class="order-meta">${label} ${date(deadline)}</div>`;
    if (now > deadline) {
      html += delivered ? button('settleUnconfirmed', '期满结算') : button('claimTimeoutRefund', '超时退款给顾客');
    }
    if (status === 2 && role === 'rider' && !order.selfDelivery && now <= deadline) {
      html += button('abandonOrder', '放弃配送（扣 50% 质押）');
    }
    if (status > 0 && now <= deadline) html += button('disputeOrder', '发起争议');
    return html;
  }

  function bindActions(contract, refresh) {
    actionContext = { contract, refresh };
    if (actionsBound) return;
    actionsBound = true;
    document.addEventListener('click', async event => {
      const button = event.target.closest('button[data-action]');
      if (!button || !actionContext) return;
      const { contract: activeContract, refresh: activeRefresh } = actionContext;
      const { action, order } = button.dataset;
      if (!['settleUnconfirmed', 'claimTimeoutRefund', 'claimStaleDispute', 'abandonOrder', 'disputeOrder', 'submitEvidence'].includes(action)) return;
      button.disabled = true;
      try {
        if (action === 'abandonOrder' && !confirm('放弃订单将扣除一半质押给顾客，确认放弃？')) return;
        const args = [order];
        if (action === 'disputeOrder' || action === 'submitEvidence') {
          const label = action === 'disputeOrder' ? '争议原因' : '证据摘要或引用';
          const value = prompt(`订单 #${order} · ${label}（公开上链，勿填个人信息）`)?.trim();
          if (!value) return;
          args.push(value);
        }
        const tx = await activeContract[action](...args);
        await tx.wait();
        await activeRefresh();
      } catch (error) {
        alert(error.shortMessage || error.message);
      } finally {
        button.disabled = false;
      }
    });
  }

  // 一页多取一个 ID 判定是否有下一页，详情仍只加载 10 笔。
  function pager(containerId, caption, refresh) {
    const container = document.getElementById(containerId);
    container.innerHTML = `<button class="btn btn-sm">上一页</button>
      <span></span> <button class="btn btn-sm">下一页</button>`;
    const [prev, next] = container.querySelectorAll('button');
    let page = 0;
    const size = 10;
    prev.onclick = () => { if (page) { page--; refresh(); } };
    next.onclick = () => { page++; refresh(); };
    const read = async (contract, query, blockTag) => {
      let current = page;
      let ids = await query(current * size, size + 1, { blockTag });
      if (ids.length === 0 && current > 0 && current === page) {
        current = page = 0;
        ids = await query(0, size + 1, { blockTag });
      }
      prev.disabled = !current;
      next.disabled = ids.length <= size;
      container.querySelector('span').textContent = caption + ' · 第 ' + (current + 1) + ' 页';
      container.hidden = !current && next.disabled;
      return Promise.all(ids.slice(0, size).map(id => contract.getOrder(id, { blockTag })));
    };
    read.reset = () => { page = 0; };
    return read;
  }

  async function syncWithdrawal(containerId, contract, account, blockTag, refresh) {
    const el = document.getElementById(containerId);
    if (!el || !contract || !account) return;
    try {
      const pending = await contract.pendingWithdrawals(account, { blockTag });
      if (pending === 0n) {
        el.classList.add('hidden');
        el.innerHTML = '';
        return;
      }
      el.classList.remove('hidden');
      el.classList.add('withdraw-banner');
      el.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div><div style="font-size:12.5px;color:#FF5000;font-weight:700">待领取余额</div>
        <div style="font-size:18px;font-weight:800;color:#171717;margin-top:2px;font-variant-numeric:tabular-nums">${ethers.formatEther(pending)} ${network.currency}</div></div>
        <button type="button" class="btn btn-sm btn-accept" data-withdraw>立即提现</button>
      </div>`;
      const btn = el.querySelector('button[data-withdraw]');
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const tx = await contract.withdraw(account);
          await tx.wait();
          await refresh();
        } catch (error) {
          alert(error.shortMessage || error.message);
        } finally {
          btn.disabled = false;
        }
      };
    } catch {
      // 忽略瞬时读取失败，等待下次轮询重试。
    }
  }

  return { pager, chainTime, actions, bindActions, network, bindNetworks, checkContract, connect, note, customerPage, syncWithdrawal, ERC20_ABI, formatAsset };
})();
