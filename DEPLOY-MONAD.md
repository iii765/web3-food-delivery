# Monad Testnet 部署清单

> 生成时间：2026-11-13 · 基于本机实测结果

## 0. 历史部署核查

2026-12-14 在区块 88007232 只读比对，该地址运行字节码与提交 `5a5f5d2` 编译结果一致，与 `a3c8e2c` 不同。当前前端要求餐费和配送费独立结算，不能接入旧合约。T0 未做新部署。以下表格为此前的历史记录。

| 项目 | 结果 |
| --- | --- |
| RPC 可达性 | ✅ `https://testnet-rpc.monad.xyz` 返回 chainId `0x279f` = 10143 |
| 已有部署地址 | `0xC2f42082b16b4c06a0020a9a4cCDf555EF8c59de` |
| 该地址链上代码 | ✅ 有字节码（非 0x），说明**之前确实部署过** |
| 该地址余额 | `0xaa87bee538000` ≈ 0.003 MON（有少量遗留，可能是协议费） |

结论：不是从零开始，是**在已有部署上迭代**。重新部署会产生新地址，需要同步前端。

## T6 验证工具

本轮仅在内存链演练。测试网部署、浏览器链接可用性和链上实收仍待单独验收。执行前核对 [Monad 官方测试网信息](https://docs.monad.xyz/developer-essentials/testnet)。

| 命令 | 网络 | 结果 |
| --- | --- | --- |
| `npm run t6:rehearse` | Hardhat 内存链 31337 | 临时部署，生成三个只在内存存在的测试钱包，执行五步并记录到账 |
| `npm run t6:check` | Monad 10143 | 只读。比对前端地址、链、部署回执、运行字节码、初始时限和质押 |
| `npm run t6:send` | Monad 10143 | 会发出五笔业务交易。必须有单独的测试网操作授权 |

1. 本地演练不需要 .env。输出在 `artifacts/t6/local-*.md`，不能作为公网证明。
2. 未来的测试网部署请保留部署交易、区块、gas、耗时、代码提交和地址。构造参数为 7200 秒，Solidity 0.8.24，viaIR 开启，优化器 runs 为 200。把新地址同步到 `frontend/config.js` 的 10143 项，使用同一提交编译。
3. 在当前进程环境中提供公开值 `MONAD_ORDER_ADDRESS` 和 `MONAD_DEPLOY_TX`。运行只读预检，无需业务私钥。预检拒绝旧版地址、错误链、不同构建或部署回执不符的情况。
4. 仅在计划真实测试时，由本机密钥管理工具临时注入 `MONAD_CUSTOMER_KEY`、`MONAD_MERCHANT_KEY` 和 `MONAD_RIDER_KEY`。三个专用账户必须不同，均需预留 gas，顾客另备 0.001 MON，骑手另备 0.01 MON 质押。不要将密钥写入代码、文档、聊天或命令历史。
5. 发单命令不会重新部署。它在检查通过后下单、接单、质押抢单、送达和确认收货。预期商家收入 0.00081 MON、骑手收入 0.00009 MON、质押返还 0.01 MON、协议费增加 0.0001 MON。
6. `artifacts/t6/monad-*.md` 会逐步记录公开地址、交易哈希、区块、gas 和耗时。文件受 Git 忽略，清理构建目录前请另存公开证据。若失败或超时，先按最后一笔哈希查回执与订单状态，直接重跑会创建新订单。同一区块若有其他收款或结算，余额增量检查可能失败，应以每单记录与回执复核。
7. 逐笔打开浏览器链接，核对部署和到账后再把公开证据摘录至本页，更新 TASKS.md。工具不会自动修改部署记录或勾选验收项。

## T6 新版测试网验收记录（2026-12-17）

- **源码基线提交**：`2d0c8ac`（分支 `feat/stage2-frontend-polish`）
- **编译配置**：Solidity `0.8.24`，`viaIR: true`，优化器 `runs: 200`，构造参数 `7200`（2 小时配送时限）
- **新合约地址**：[`0x21626a9980D22B389A93CC7367ad3CAf51F986c4`](https://testnet.monadexplorer.com/address/0x21626a9980D22B389A93CC7367ad3CAf51F986c4)（注：`testnet.monadexplorer.com` 当前 308 重定向至 `https://testnet.monadvision.com/`）
- **前端同步**：已写入 `frontend/config.js` 的 `"10143".contractAddress`，并通过 `npm run t6:check` 只读校验（`部署核对通过 10143 0x21626a9980D22B389A93CC7367ad3CAf51F986c4`）

### 交易明细（订单 #1，本金 0.001 MON = 餐费 0.0009 + 配送费 0.0001，质押 0.01 MON）

| 步骤 | 交易哈希 | 区块 | Gas | 耗时 |
|---|---|---:|---:|---:|
| 部署合约 | [`0xae8f...383f`](https://testnet.monadexplorer.com/tx/0xae8f1e158f52047953aa443c915ad299f31ceee7ba1342d22f6bfdd19b2c383f) | 88962542 | 2784634 | 9605 ms |
| [1/5] 创建订单 | [`0x172b...67cd`](https://testnet.monadexplorer.com/tx/0x172b559b8d868c72b5d6be645fe1222ff633406a40274ef469fb3ec9ec3667cd) | 88963176 | 346600 | 4587 ms |
| [2/5] 商家接单 | [`0x7149...3938`](https://testnet.monadexplorer.com/tx/0x71494219b14c0c9e49c2d73b513ef971b4d547980439dd7898f0b7333acd3938) | 88963190 | 200010 | 4316 ms |
| [3/5] 骑手质押抢单 | [`0x540a...4d0f`](https://testnet.monadexplorer.com/tx/0x540a944bafb6b4c3ff3c7bc126d467d17dfeb782095a34cbcdbc6dcc4ddd4d0f) | 88963204 | 190307 | 3114 ms |
| [4/5] 确认送达 | [`0x75f2...6ecd`](https://testnet.monadexplorer.com/tx/0x75f28aa518dbaceb33c9be157d82035f3a59a2fbd84590a96cfe671297f06ecd) | 88963216 | 53018 | 3973 ms |
| [5/5] 顾客确认收货 | [`0x82ee...532a`](https://testnet.monadexplorer.com/tx/0x82eeddf84326a1b51a2ae754f6ab7e6269890bcb60eb9c31821b1e2ea0a4532a) | 88963229 | 164850 | 3522 ms |

### 链上实收核对结果

- 商家实收：`810000000000000` wei（`0.00081 MON`，餐费 90%）
- 骑手实收：`90000000000000` wei（`0.00009 MON`，配送费 90%）+ 退还质押 `10000000000000000` wei（`0.01 MON`）
- 协议费增加：`100000000000000` wei（`0.0001 MON`）
- 链上实查状态：`orderCount() == 1`、`order1.status == 4`、`order1.lockedStake == 0`、`protocolFees() == 100000000000000` wei（`0.0001 MON`），与链下计算完全一致。

### 真实 MetaMask 浏览器四端实测验收（2026-12-25）

- **订单 `#3`**（`1份宫保鸡丁和1份米饭`，`0.6 MON` = 餐费 `0.5` + 配送费 `0.1`，骑手质押 `0.01 MON`）：通过真实 MetaMask 三账户在四端页面手动完成下单 → 商家接单 → 骑手质押抢单 → 确认送达 → 顾客确认收货。链上核对状态为 `Completed`、`lockedStake = 0`，分账精确落账（商家 `0.45 MON`、骑手 `0.09 MON` + 退押 `0.01 MON`、协议费 `0.06 MON`），累计 `protocolFees` 增至 `0.0601 MON`。
- **管理端 Owner 面板实测**：通过真实 MetaMask 连接 Owner 账户执行 `withdrawFees` 提取全部 `0.0601 MON` 协议费。链上复核 `protocolFees() == 0`，合约剩余余额 `0.6 MON` 与待取消的订单 `#2` 托管资金精确一致。

## v2 安全升级测试网验收记录（2026-12-25）

- **源码基线提交**：`cc926d8`（分支 `feat/v2-contract-security`，新增 OpenZeppelin `ReentrancyGuard`、Pull 提现兜底 `pendingWithdrawals`/`withdraw`、过期 `Pending` 清理、顾客链上分页 `getCustomerOrdersPage`）
- **新 v2 合约地址**：[`0x200aC08Dc70453fDEafC5f3c17b31B1E09783149`](https://testnet.monadexplorer.com/address/0x200aC08Dc70453fDEafC5f3c17b31B1E09783149)（注：`testnet.monadexplorer.com` 当前 308 重定向至 `https://testnet.monadvision.com/`）
- **前端同步**：已写入 `frontend/config.js` 的 `"10143".contractAddress`，通过 `npm run t6:check` 只读校验（`部署核对通过 10143 0x200aC08Dc70453fDEafC5f3c17b31B1E09783149`）

### 交易明细（订单 #1，本金 0.001 MON = 餐费 0.0009 + 配送费 0.0001，质押 0.01 MON）

| 步骤 | 交易哈希 | 区块 | Gas | 耗时 |
|---|---|---:|---:|---:|
| 部署 v2 合约 | [`0x4d6d...f6f4`](https://testnet.monadexplorer.com/tx/0x4d6d16e0c3a07d4b1ef017d89e7ceec0ec6f96a54b269ea9bb86bf844c2af6f4) | 90993725 | 2992395 | 7037 ms |
| [1/5] 创建订单 | [`0xbc5f...e969`](https://testnet.monadexplorer.com/tx/0xbc5f65fe037f918069b9d98ff301eef0e54f605865c7fbf09b39eea1fa4de969) | 90993874 | 346600 | 3213 ms |
| [2/5] 商家接单 | [`0x1588...96ad`](https://testnet.monadexplorer.com/tx/0x1588760e20db366254a6fed74de658b7ffc33bb63fdc0ee04f7cc760592096ad) | 90993885 | 200045 | 3149 ms |
| [3/5] 骑手质押抢单 | [`0xfe89...24d`](https://testnet.monadexplorer.com/tx/0xfe89cddf8a98e6520e84310cbee63540495d5c888bdfe8c2448a8fa78bfc024d) | 90993896 | 190307 | 4017 ms |
| [4/5] 确认送达 | [`0x490d...59fe`](https://testnet.monadexplorer.com/tx/0x490d8a479f7e83da3925a970c8c4307fd6c5b7e45108ed68d5178151e01b59fe) | 90993909 | 53087 | 4475 ms |
| [5/5] 顾客确认收货 | [`0x278c...634d`](https://testnet.monadexplorer.com/tx/0x278c603225ae2de21e7ecbb912b4475bbc60127515d135dd5da0fc119bbc634d) | 90993923 | 176234 | 3069 ms |

### 链上实收与 v2 接口复核结果

- 商家实收：`810000000000000` wei（`0.00081 MON`）
- 骑手实收：`90000000000000` wei（`0.00009 MON`）+ 退还质押 `10000000000000000` wei（`0.01 MON`）
- 协议费增加：`100000000000000` wei（`0.0001 MON`）
- v2 新接口实查：`orderCount() == 1`、`protocolFees() == 100000000000000` wei、`pendingWithdrawals(ZeroAddress) == 0`、`getCustomerOrdersPage(customer, 0, 5) == [1]`，与预期完全一致。

## v3 功能升级测试网验收记录（2027-01-02）

- **源码基线提交**：`811c638`（堆叠分支 `feat/f1-merchant-and-fulfillment` → `feat/f2-reputation` → `feat/f3-erc20-payments` → `feat/f4-encrypted-delivery`）
- **编译配置**：Solidity `0.8.24`，`viaIR: true`，优化器 `runs: 200`，`OrderContract` 构造参数 `7200`（2 小时配送时限），默认 `acceptTimeout = 900`、`requireRegisteredMerchant = false`、`tokens = []`（仅原生 `MON`，未部署 `MockERC20.sol`）
- **新 v3 四合约地址**（注：`testnet.monadexplorer.com` 当前 308 重定向至 `https://testnet.monadvision.com/`）：
  - `OrderContract`（`20514` bytes）：[`0x71003977FBb2AE4E50dd6c3Ae3dA8C6737881F3F`](https://testnet.monadexplorer.com/address/0x71003977FBb2AE4E50dd6c3Ae3dA8C6737881F3F)
  - `MerchantRegistry`（`5899` bytes）：[`0xd05e67893B927366D5b1b943ad089dEA33C1395F`](https://testnet.monadexplorer.com/address/0xd05e67893B927366D5b1b943ad089dEA33C1395F)
  - `ReputationRegistry`（`5182` bytes）：[`0x60D07e6f53aBD6473907ef5B50A035039210e261`](https://testnet.monadexplorer.com/address/0x60D07e6f53aBD6473907ef5B50A035039210e261)
  - `DeliveryVault`（`4414` bytes）：[`0xef2f922538dE73f94c29a216e31E7FB5c8Ff8eea`](https://testnet.monadexplorer.com/address/0xef2f922538dE73f94c29a216e31E7FB5c8Ff8eea)
- **前端同步与只读校验**：已写入 `frontend/config.js` 的 `"10143"` 配置块，通过 `npm run t6:check`（`部署核对通过 10143 0x71003977FBb2AE4E50dd6c3Ae3dA8C6737881F3F`），四合约链上字节码与本地编译产物完全一致，且跨合约互绑校验通过（`order.merchantRegistry == MerchantRegistry`、`order.reputationRegistry == ReputationRegistry`、`order.requireRegisteredMerchant == false`、`order.acceptTimeout == 900`、`reputation.orderContract == OrderContract`、`vault.orderContract == OrderContract`）。

### 交易明细（订单 #1，本金 0.001 MON = 餐费 0.0009 + 配送费 0.0001，质押 0.01 MON）

| 步骤 | 交易哈希 | 区块 | Gas | 耗时 |
|---|---|---:|---:|---:|
| 部署 OrderContract | [`0x5368...87c8`](https://testnet.monadexplorer.com/tx/0x53684703f211e03cb511e43238a7d1f6de24f88f8d6bc82e8605b889109287c8) | 93365830 | 4636145 | 2662 ms |
| [1/5] 创建订单 | [`0x80aa...8732`](https://testnet.monadexplorer.com/tx/0x80aa9b3c05c5df8dec45ded5872e8277c2e9eff0f4916c81fe214391af608732) | 93366017 | 365041 | 5131 ms |
| [2/5] 商家接单 | [`0x5d25...6c3e`](https://testnet.monadexplorer.com/tx/0x5d2598db61084f50fa829bf8f9e640dbba41ba47b8f6377f880e353572736c3e) | 93366034 | 248256 | 4352 ms |
| [3/5] 骑手质押抢单 | [`0xfed0...e588`](https://testnet.monadexplorer.com/tx/0xfed0e6148f11a4562d88a999b4c074e720c3671210770c9e034f839e28f6e588) | 93366046 | 190352 | 4027 ms |
| [4/5] 确认送达 | [`0x4335...5de3`](https://testnet.monadexplorer.com/tx/0x433554808f85bc7a983e7dd0e93c2f5b75864ad1f3114b7dd64df12857cc5de3) | 93366061 | 53532 | 4811 ms |
| [5/5] 顾客确认收货 | [`0xd15e...cc26`](https://testnet.monadexplorer.com/tx/0xd15eb9d4c1f64d181e038320962d3b6563342997a6d5ecfd7241d6b01acbcc26) | 93366076 | 253181 | 5505 ms |

### 链上实收与 v3 钩子复核结果

- 商家实收：`810000000000000` wei（`0.00081 MON`）
- 骑手实收：`90000000000000` wei（`0.00009 MON`）+ 退还质押 `10000000000000000` wei（`0.01 MON`）
- 协议费增加：`100000000000000` wei（`0.0001 MON`）
- v3 状态与 `ReputationRegistry` 钩子实查：`orderCount() == 1`、`protocolFees() == 100000000000000` wei、`pendingWithdrawals(ZeroAddress) == 0`、商家（`0x9D1Df60dCD8258C023286E1dB725042b1E772435`）`acceptedCount == 1 / completedCount == 1 / timeoutCount == 0 / disputeCount == 0`、骑手（`0x3AcC3F2F7f11077444984ec81a8F0bc96D5BB5ce`）`completedCount == 1 / abandonedCount == 0 / timeoutCount == 0 / disputeCount == 0`，与预期完全一致。

### 独立补充部署：`RiderRegistry`（2027-01-02）

- **源码提交**：`1de6bc3`（分支 `feat/e-ui-overhaul`，仅新增独立 `contracts/RiderRegistry.sol`，既有 4 个 v3 合约地址不变）
- **`RiderRegistry` 地址**：[`0xd7C295DBc8568526c435B0f0a5460419D7728830`](https://testnet.monadexplorer.com/address/0xd7C295DBc8568526c435B0f0a5460419D7728830)
- **部署交易**：[`0x6a6b...16cd`](https://testnet.monadexplorer.com/tx/0x6a6b8c87db0738674516e41742b3328352328ad269b1bce7225b50c7df1716cd) · 区块 `93378491` · Gas `1199051` · 耗时 `4109 ms`
- **前端同步**：已写入 `frontend/config.js` 的 `"10143".riderRegistryAddress`，并导出 `window.RIDER_REGISTRY_ABI`。

### 链上源码开源验证（2027-01-02）

已在 **MonadVision Sourcify**（`https://sourcify-api-monad.blockvision.org`）与**全球 Sourcify v2**（`https://sourcify.dev/server/v2`）完成全部 5 个合约的源码验证，均为最高等级完全匹配（`perfect` / `exact_match`）：

| 合约 | 地址 | MonadVision 验证状态 | 全球 Sourcify v2 状态 |
| --- | --- | --- | --- |
| `OrderContract` | [`0x7100...1F3F`](https://testnet.monadvision.com/contracts/full_match/10143/0x71003977FBb2AE4E50dd6c3Ae3dA8C6737881F3F/) | `perfect` (`full_match`) | [`exact_match`](https://repo.sourcify.dev/10143/0x71003977FBb2AE4E50dd6c3Ae3dA8C6737881F3F) |
| `MerchantRegistry` | [`0xd05e...395F`](https://testnet.monadvision.com/contracts/full_match/10143/0xd05e67893B927366D5b1b943ad089dEA33C1395F/) | `perfect` (`full_match`) | [`exact_match`](https://repo.sourcify.dev/10143/0xd05e67893B927366D5b1b943ad089dEA33C1395F) |
| `RiderRegistry` | [`0xd7C2...8830`](https://testnet.monadvision.com/contracts/full_match/10143/0xd7C295DBc8568526c435B0f0a5460419D7728830/) | `perfect` (`full_match`) | [`exact_match`](https://repo.sourcify.dev/10143/0xd7C295DBc8568526c435B0f0a5460419D7728830) |
| `ReputationRegistry` | [`0x60D0...e261`](https://testnet.monadvision.com/contracts/full_match/10143/0x60D07e6f53aBD6473907ef5B50A035039210e261/) | `perfect` (`full_match`) | [`exact_match`](https://repo.sourcify.dev/10143/0x60D07e6f53aBD6473907ef5B50A035039210e261) |
| `DeliveryVault` | [`0xef2f...8eea`](https://testnet.monadvision.com/contracts/full_match/10143/0xef2f922538dE73f94c29a216e31E7FB5c8Ff8eea/) | `perfect` (`full_match`) | [`exact_match`](https://repo.sourcify.dev/10143/0xef2f922538dE73f94c29a216e31E7FB5c8Ff8eea) |

## 1. 部署前准备

- [ ] 准备一个**专用部署钱包**，不要用主钱包私钥
- [ ] 领测试网 MON：Monad Faucet（官方 Discord 或 faucet 站点），至少 0.5 MON
- [ ] 私钥只通过环境变量传入，绝不写进仓库：
      `export PRIVATE_KEY=0x...`
- [ ] 确认 `hardhat.config.js` 的 `monadTestnet.accounts` 读的是 `process.env.PRIVATE_KEY`（当前实现如此）

## 2. 部署

```bash
export PRIVATE_KEY=0x...
npx hardhat run scripts/deploy-order.js --network monadTestnet
```

⚠️ **注意**：`deploy-order.js` 里的 `updateLocalFrontendConfig()` **只更新 31337（本地）** 的地址，
10143 的地址需要手动改 `frontend/config.js` 里 `"10143".contractAddress`。

## 3. 部署后验证

- [ ] 拿新地址查链上代码：
```bash
curl -s -X POST https://testnet-rpc.monad.xyz \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getCode","params":["<新地址>","latest"]}'
# 返回不应是 "0x"
```
- [ ] 浏览器打开 `https://testnet.monadexplorer.com/address/<新地址>` 确认合约已创建
- [ ] 前端手动切到 Monad Testnet，走一遍：下单 → 商家接单 → 骑手质押抢单 → 骑手送达 → 确认收货 → 查分账

## 4. 常见坑（按踩中概率排序）

1. **MetaMask 网络参数**：chainId 必须传十进制 `10143` 或十六进制 `0x279f`，两种写法表示同一网络
2. **公共 RPC 限流**：`testnet-rpc.monad.xyz` 是公共端点，并发高时返回 429。部署多次失败先怀疑这个，换私用 RPC 或降低频率
3. **gas 配置**：Monad 对 EIP-1559 支持与以太坊略有差异，如果 `maxFeePerGas` 相关报错，退回 legacy gasPrice
4. **前端地址没更新**：部署成功但页面报 "no contract"，90% 是 `frontend/config.js` 没同步
5. **私钥格式**：要带 `0x` 前缀，且长度 66；缺前缀会导致 Hardhat 抛 invalid account

## 5. 回滚

合约无法回滚，只能：
- 若要查看旧订单，须使用与旧接口匹配的前端和地址，单改当前配置无法恢复旧版
- 旧合约里的资金仍可读取，但新逻辑不会生效

**建议**：每次部署把新地址记到 `docs/deployments.md`（地址 / 时间 / commit hash），否则三次之后没人分得清哪个是哪个。

## 6. 记账模板

| 日期 | 网络 | 合约地址 | commit | 备注 |
| --- | --- | --- | --- | --- |
| 部署日期未知 | Monad 10143 | 0xC2f42082b16b4c06a0020a9a4cCDf555EF8c59de | `5a5f5d2` 字节码匹配 | 旧版，部署提交未记录 |
| 2026-12-17 | Monad 10143 | 0x21626a9980D22B389A93CC7367ad3CAf51F986c4 | `2d0c8ac` | T6 新版部署并完成 5 步真实订单核对（`protocolFees` = `0.0001 MON`） |
| 2026-12-25 | Monad 10143 | 0x200aC08Dc70453fDEafC5f3c17b31B1E09783149 | `cc926d8` | v2 安全升级部署并完成 5 步实链与新接口核对（`protocolFees` = `0.0001 MON`） |
| 2027-01-02 | Monad 10143 | 0x71003977FBb2AE4E50dd6c3Ae3dA8C6737881F3F | `811c638` | v3 四合约升级部署（附 `MerchantRegistry` `0xd05e...395F`、`ReputationRegistry` `0x60D0...e261`、`DeliveryVault` `0xef2f...8eea`），完成 5 步实链与信誉钩子核对（`protocolFees` = `0.0001 MON`） |
| 2027-01-02 | Monad 10143 | 0xd7C295DBc8568526c435B0f0a5460419D7728830 | `1de6bc3` | 新增独立 `RiderRegistry` 骑手注册表合约（区块 `93378491`，gas `1199051`），不动既有 v3 四合约 |
