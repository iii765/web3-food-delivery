# 🛵 Web3 外卖平台

一个基于 Solidity 智能合约的外卖订单 MVP。用户下单时资金进入合约托管；订单完成后，合约按规则自动结算给商家、骑手和协议。

## 功能

- 用户：创建订单、待接单时取消订单、确认收货、查看订单历史
- 商家：接单、查看进行中与历史订单
- 骑手：抢单、确认送达、查看配送历史
- 管理员：通过只读看板查看订单、链上事件和协议费用。发起争议和管理员裁决目前仅有合约接口
- 自动分账：用户确认收货后自动执行

## 分账规则

| 骑手配送的费用项 | 收款人 | 协议费 |
| --- | --- | --- |
| 餐费 | 商家 90% | 餐费的 10% |
| 配送费 | 骑手 90% | 配送费的 10% |

商家和骑手各自的金额向下取整到 wei，余款计入协议费。合约没有商家自配送流程。尚无骑手时若管理员裁决强制结算，顾客收回全部配送费，只有餐费参与分账。

订单备注会公开上链，请使用虚构数据，不要填写电话、地址等个人信息。

## 技术栈

- Solidity `0.8.24` + Hardhat
- ethers.js v6 + MetaMask
- 原生 HTML/CSS/JavaScript 三个业务端和一个只读管理端
- 本地链：Hardhat Local（Chain ID `31337`）
- 可选测试网：Monad Testnet（Chain ID `10143`）

## 项目结构

```text
contracts/OrderContract.sol  # 核心订单与托管分账合约
test/OrderContract.js        # 合约测试
scripts/deploy-order.js      # 部署并同步本地前端合约地址
scripts/demo-order.js        # 自动完成一笔订单的演示脚本
scripts/serve-frontend.js    # 提供网页、编译后的合约 ABI 和本地 ethers 库
frontend/
  ├── index.html             # 导航页
  ├── customer.html          # 用户端
  ├── merchant.html          # 商家端
  ├── rider.html             # 骑手端
  ├── admin.html             # 管理端
  ├── order-ui.js           # 网络、钱包连接与合约兼容检查
  └── config.js              # 共享网络和合约地址配置
TEST_GUIDE.md                # 完整本地联调说明
```

## 快速开始（本地联调）

```bash
node --version        # 使用 Node 22
npm ci
npm test
```

T0 基线为 23 项通过。本地运行不需要 .env。请用项目自带的 HTTP 服务，四端通过它读取 Hardhat 编译出的合约接口（ABI）和锁定版本的 ethers，无需前端构建或 CDN。

随后打开 **3 个终端**：

```bash
# 终端 A：启动本地区块链，测试期间不要关闭
npm run node

# 终端 B：部署合约，并自动同步 frontend/config.js
npm run deploy:local

# 终端 C：启动前端 HTTP 服务，测试期间不要关闭
npm run serve
```

部署后可在终端 B 运行 `npm run demo`。它复用本地地址，每次创建新订单并检查商家、骑手和协议的实际增量。

浏览器访问：<http://127.0.0.1:8081/>

MetaMask 添加 Hardhat Local：

| 配置 | 值 |
| --- | --- |
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `31337` |
| 货币符号 | `ETH` |

从终端 A 的输出导入本地测试账户：Account #0 为用户、#1 为商家、#2 为骑手。**仅使用 Hardhat 自动生成的测试私钥，绝不导入真实钱包私钥。**

完整的启动、角色切换、停止服务说明见 [TEST_GUIDE.md](./TEST_GUIDE.md)。

## 角色测试顺序

要查看实时事件，先打开管理端，再按下列顺序操作。

1. 用户端：连接 Account #0，以 Account #1 为商家创建订单。
2. 商家端：切换至 Account #1，接单。
3. 骑手端：切换至 Account #2，抢单并确认送达。
4. 用户端：切回 Account #0，确认收货，触发自动分账。
5. 管理端：核对订单、事件与协议费用。

顾客、商家和骑手页面需主动点击“连接钱包”，管理端通过 RPC 只读查询。切换网络会重新加载页面，请重新连接钱包。同一浏览器源已授权后 MetaMask 可能不会再次显示授权弹窗，这是正常行为。

## 常用命令

```bash
npm test              # 运行合约测试
npm run node          # 启动 Hardhat 本地链（8545）
npm run deploy:local  # 部署本地合约并更新前端配置
npm run serve         # 启动前端服务（8081）
npm run demo          # 自动演示完整订单流程
```

按 `Ctrl+C` 可停止 `npm run node` 或 `npm run serve`。重启本地链会清空合约和订单数据，因此必须再次运行 `npm run deploy:local`。

## Monad Testnet（可选）

仓库中的 Monad 地址为旧合约，页面会拒绝不兼容的分账接口。T0 没有部署新版。后续按 [部署清单](DEPLOY-MONAD.md) 验证新版后才能使用测试网。

在 `.env` 配置 `MONAD_RPC_URL` 和 `PRIVATE_KEY` 后：

```bash
npx hardhat run scripts/deploy-order.js --network monadTestnet
```

不要提交 `.env` 或任何真实私钥。测试网部署地址需要有意识地更新到 `frontend/config.js` 的 `10143` 配置中。

## 履约期限

部署构造参数为配送时限（秒），脚本传入 7200。管理员的 `setDeliveryTimeout` 只影响后续订单。以链上时间为准，截止当秒仍可履约。待接单过期时由顾客取消，已接单或配送中的过期订单可由任何人调用 `claimTimeoutRefund`，订单款归原顾客。送达后顾客可确认收货，24 小时内可申诉。超过 24 小时且无争议，任何人可调用 `settleUnconfirmed` 按原比例分账。期限不会自行发送交易，业务页面按最新区块显示按钮。

## 争议与退款

订单参与方可发起争议并提交公开的非敏感凭据引用。管理端浏览数据无需钱包，查看争议后提交裁决需要合约管理员签名。以 1 个基点等于 0.01% 录入退款比例，3000 即 30%。争议开始后 72 小时内可裁决，逾期仅顾客可领取全款。

总退款和餐费退款均按比例向下取整，二者之差从配送费中扣除。剩余餐费和配送费分别按原规则结算，无骑手则剩余配送费也退顾客。各项余数归协议。链上 `settlements` 记录实际金额。为容纳新增的公开订单字段，编译使用 Solidity 0.8.24 的 viaIR 和优化器（200 次）。

## 骑手质押

抢单时随交易附上 `riderStake()` 返回的原生币金额，初始为 0.01，管理员可为未来抢单调整。每单记录实际质押。履约结算、争议裁决或仲裁超时全额退骑手。到期前主动放弃，向顾客赔付质押的一半（取整到 wei，余数退骑手），重新开放抢单且不延长截止时间。超时未送达，全部质押赔给顾客。赔付和质押退回独立于订单分账。
