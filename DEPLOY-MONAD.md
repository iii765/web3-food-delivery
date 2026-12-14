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
