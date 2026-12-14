const { expect } = require("chai");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

describe("T0 本地联调", function () {
  this.timeout(30000);

  for (const [script, marker] of [
    ["deploy-order.js", "餐费 90%"],
    ["demo-order.js", "到账核对通过"],
  ]) {
    it(`${script} 在独立内存链上成功执行`, () => {
      const output = execFileSync(process.execPath, [path.join(__dirname, "../scripts", script)], {
        encoding: "utf8",
        env: { ...process.env, HARDHAT_NETWORK: "hardhat", PRIVATE_KEY: "" },
      });
      expect(output).to.include(marker);
    });
  }
});
