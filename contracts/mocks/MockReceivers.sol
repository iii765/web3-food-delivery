// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IOrderTarget {
    function createOrder(
        address payable merchant,
        uint256 foodAmount,
        uint256 deliveryFee,
        string calldata metadata
    ) external payable returns (uint256);

    function acceptOrder(uint256 orderId) external;
    function claimOrder(uint256 orderId) external payable;
    function abandonOrder(uint256 orderId) external;
    function confirmDelivery(uint256 orderId) external;
    function confirmReceipt(uint256 orderId) external;
    function cancelOrder(uint256 orderId) external;
    function disputeOrder(uint256 orderId, string calldata reason) external;
    function withdraw(address payable to) external;
}

contract RejectingReceiver {
    receive() external payable {
        revert("Reject ETH");
    }

    function createOrder(
        address target,
        address payable merchant,
        uint256 foodAmount,
        uint256 deliveryFee,
        string calldata metadata
    ) external payable returns (uint256) {
        return IOrderTarget(target).createOrder{value: msg.value}(merchant, foodAmount, deliveryFee, metadata);
    }

    function acceptOrder(address target, uint256 orderId) external {
        IOrderTarget(target).acceptOrder(orderId);
    }

    function claimOrder(address target, uint256 orderId) external payable {
        IOrderTarget(target).claimOrder{value: msg.value}(orderId);
    }

    function abandonOrder(address target, uint256 orderId) external {
        IOrderTarget(target).abandonOrder(orderId);
    }

    function confirmDelivery(address target, uint256 orderId) external {
        IOrderTarget(target).confirmDelivery(orderId);
    }

    function confirmReceipt(address target, uint256 orderId) external {
        IOrderTarget(target).confirmReceipt(orderId);
    }

    function disputeOrder(address target, uint256 orderId, string calldata reason) external {
        IOrderTarget(target).disputeOrder(orderId, reason);
    }

    function withdraw(address target, address payable to) external {
        IOrderTarget(target).withdraw(to);
    }
}

contract ReentrantReceiver {
    bool public attackMode;
    bool public rejectMode;
    bool public reentered;
    address public target;

    function setTarget(address newTarget) external {
        target = newTarget;
    }

    function setAttackMode(bool enabled) external {
        attackMode = enabled;
    }

    function setRejectMode(bool enabled) external {
        rejectMode = enabled;
    }

    receive() external payable {
        if (attackMode) {
            attackMode = false;
            try IOrderTarget(target).withdraw(payable(address(this))) {
                reentered = true;
            } catch {}
        } else if (rejectMode) {
            revert("Reject");
        }
    }

    function createOrder(
        address orderTarget,
        address payable merchant,
        uint256 foodAmount,
        uint256 deliveryFee,
        string calldata metadata
    ) external payable returns (uint256) {
        return IOrderTarget(orderTarget).createOrder{value: msg.value}(merchant, foodAmount, deliveryFee, metadata);
    }

    function cancelOrder(address orderTarget, uint256 orderId) external {
        IOrderTarget(orderTarget).cancelOrder(orderId);
    }

    function attackWithdraw(address payable to) external {
        IOrderTarget(target).withdraw(to);
    }
}
