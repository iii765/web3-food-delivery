// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title MockERC20
 * @notice 仅用于本地 Hardhat/Foundry 自动化测试的标准 ERC-20 稳定币模拟器（不部署公网）
 */
contract MockERC20 is ERC20 {
    uint8 private immutable _tokenDecimals;

    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) {
        _tokenDecimals = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _tokenDecimals;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/**
 * @title RejectingERC20
 * @notice 模拟黑名单/拒收地址（如 USDC blacklist）在 transfer 时失败，用于测试 Pull 兜底
 */
contract RejectingERC20 is MockERC20 {
    address public blockedRecipient;

    constructor() MockERC20("Blocked USD", "bUSD", 6) {}

    function setBlockedRecipient(address target) external {
        blockedRecipient = target;
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        if (to == blockedRecipient) {
            revert("Recipient blocked");
        }
        return super.transfer(to, value);
    }
}

/**
 * @title FeeOnTransferERC20
 * @notice 模拟转账扣费代币（每次转账扣 1%），用于验证合约拒绝非足额到账代币
 */
contract FeeOnTransferERC20 is MockERC20 {
    constructor() MockERC20("Tax USD", "tUSD", 6) {}

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        uint256 fee = value / 100;
        _spendAllowance(from, _msgSender(), value);
        if (fee > 0) _burn(from, fee);
        _transfer(from, to, value - fee);
        return true;
    }
}
