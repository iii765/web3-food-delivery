const { expect } = require("chai");
const { ethers, artifacts } = require("hardhat");
const { execFileSync } = require("node:child_process");
const { verifyDeployment, verifySigners, cleanEnv } = require("../scripts/verify-monad");

describe("T6 本地验证工具", function () {
  this.timeout(30000);

  it("三份独立签名完成本地演练并核对分账", () => {
    const output = execFileSync(process.execPath, [require.resolve("../scripts/verify-monad"), "--local"], {
      encoding: "utf8", env: { ...process.env, PRIVATE_KEY: "", HARDHAT_NETWORK: "hardhat" },
    });
    expect(output).to.include("部署核对通过 31337");
    expect(output).to.include("协议费增加 100000000000000（wei）");
    expect(output.match(/交易 0x[0-9a-f]{64}/g)).to.have.length(5);
  });

  it("链、编译结果、部署交易、金额和时限必须匹配", async () => {
    const instance = await ethers.deployContract("OrderContract", [7200]);
    const address = await instance.getAddress();
    const artifact = await artifacts.readArtifact("OrderContract");
    const hash = instance.deploymentTransaction().hash;
    const verify = (chain = 31337n, tx = hash, build = artifact) =>
      verifyDeployment(ethers.provider, chain, address, tx, build);
    await verify();
    await expect(verify(10143n)).to.be.rejectedWith("网络 ID 不匹配");
    await expect(verify(31337n, hash, { deployedBytecode: "0x" })).to.be.rejectedWith("部署代码");
    await expect(verify(31337n, ethers.ZeroHash)).to.be.rejectedWith("部署回执");
    await instance.setDeliveryTimeout(7);
    await expect(verify()).to.be.rejectedWith("配送时限");
    await instance.setRiderStake(3);
    await expect(verify()).to.be.rejectedWith("质押金额");
  });

  it("签名角色重复或未备足质押和 gas 时中止", async () => {
    const [a, b, c] = await ethers.getSigners();
    await verifySigners([a, b, c]);
    await expect(verifySigners([a, b, a])).to.be.rejectedWith("不同账户");
    const empty = ethers.Wallet.createRandom().connect(ethers.provider);
    await expect(verifySigners([a, b, empty])).to.be.rejectedWith("骑手余额不足");
  });

  it("cleanEnv 剥离首尾引号与空白并保留有效值", () => {
    const hex = "0x" + "11".repeat(32);
    expect(cleanEnv(`  "${hex}"  `)).to.equal(hex);
    expect(cleanEnv(`'${hex}'`)).to.equal(hex);
    expect(cleanEnv("  https://testnet-rpc.monad.xyz \t")).to.equal("https://testnet-rpc.monad.xyz");
    expect(cleanEnv("")).to.equal("");
    expect(cleanEnv(undefined)).to.equal("");
  });
});
