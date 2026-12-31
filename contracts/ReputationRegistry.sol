// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IOrderParticipants {
    function getOrderParticipants(uint256 orderId)
        external view
        returns (address customer, address merchant, address rider, uint8 status, bool selfDelivery);
}

/**
 * @title ReputationRegistry
 * @notice 链上客观履约统计与订单 1-5 星评价合约
 */
contract ReputationRegistry {
    address public owner;
    address public orderContract;

    struct MerchantStats {
        uint256 acceptedCount;
        uint256 completedCount;
        uint256 timeoutCount;
        uint256 disputeCount;
        uint256 ratingSum;
        uint256 ratingCount;
    }

    struct RiderStats {
        uint256 completedCount;
        uint256 abandonedCount;
        uint256 timeoutCount;
        uint256 disputeCount;
        uint256 ratingSum;
        uint256 ratingCount;
    }

    struct Review {
        uint8 score;
        string comment;
        uint256 timestamp;
        bool exists;
    }

    mapping(address => MerchantStats) public merchantStats;
    mapping(address => RiderStats) public riderStats;
    mapping(uint256 => Review) public merchantReviews;
    mapping(uint256 => Review) public riderReviews;

    event OrderContractUpdated(address indexed orderContract);
    event MerchantRated(
        uint256 indexed orderId,
        address indexed merchant,
        address indexed customer,
        uint8 score,
        string comment
    );
    event RiderRated(
        uint256 indexed orderId,
        address indexed rider,
        address indexed customer,
        uint8 score,
        string comment
    );

    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner");
        _;
    }

    modifier onlyOrderContract() {
        require(msg.sender == orderContract, "Only order contract");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function setOrderContract(address _orderContract) external onlyOwner {
        require(_orderContract != address(0), "Invalid order contract");
        orderContract = _orderContract;
        emit OrderContractUpdated(_orderContract);
    }

    function recordAccepted(address merchant) external onlyOrderContract {
        merchantStats[merchant].acceptedCount += 1;
    }

    function recordCompleted(address merchant, address rider, bool selfDelivery) external onlyOrderContract {
        merchantStats[merchant].completedCount += 1;
        if (!selfDelivery && rider != address(0)) {
            riderStats[rider].completedCount += 1;
        }
    }

    function recordTimeout(address merchant, address rider, bool selfDelivery) external onlyOrderContract {
        merchantStats[merchant].timeoutCount += 1;
        if (!selfDelivery && rider != address(0)) {
            riderStats[rider].timeoutCount += 1;
        }
    }

    function recordDisputed(address merchant, address rider, bool selfDelivery) external onlyOrderContract {
        merchantStats[merchant].disputeCount += 1;
        if (!selfDelivery && rider != address(0)) {
            riderStats[rider].disputeCount += 1;
        }
    }

    function recordAbandoned(address rider) external onlyOrderContract {
        if (rider != address(0)) {
            riderStats[rider].abandonedCount += 1;
        }
    }

    /**
     * @notice 仅已完成订单的顾客可提交评价（自配送或无骑手订单忽略 riderScore）
     */
    function rateOrder(
        uint256 orderId,
        uint8 merchantScore,
        string calldata merchantComment,
        uint8 riderScore,
        string calldata riderComment
    ) external {
        require(orderContract != address(0), "Order contract not set");
        (address customer, address merchant, address rider, uint8 status, bool selfDelivery) =
            IOrderParticipants(orderContract).getOrderParticipants(orderId);

        require(msg.sender == customer, "Only customer");
        require(status == 4, "Order not completed");
        require(!merchantReviews[orderId].exists, "Already rated");
        require(merchantScore >= 1 && merchantScore <= 5, "Invalid merchant score");

        merchantReviews[orderId] = Review({
            score: merchantScore,
            comment: merchantComment,
            timestamp: block.timestamp,
            exists: true
        });
        merchantStats[merchant].ratingSum += merchantScore;
        merchantStats[merchant].ratingCount += 1;
        emit MerchantRated(orderId, merchant, customer, merchantScore, merchantComment);

        if (!selfDelivery && rider != address(0)) {
            require(riderScore >= 1 && riderScore <= 5, "Invalid rider score");
            riderReviews[orderId] = Review({
                score: riderScore,
                comment: riderComment,
                timestamp: block.timestamp,
                exists: true
            });
            riderStats[rider].ratingSum += riderScore;
            riderStats[rider].ratingCount += 1;
            emit RiderRated(orderId, rider, customer, riderScore, riderComment);
        }
    }

    function getMerchantStats(address merchant) external view returns (MerchantStats memory) {
        return merchantStats[merchant];
    }

    function getRiderStats(address rider) external view returns (RiderStats memory) {
        return riderStats[rider];
    }

    function getMerchantAverageRating(address merchant) external view returns (uint256 avgX100, uint256 count) {
        MerchantStats storage s = merchantStats[merchant];
        if (s.ratingCount == 0) return (0, 0);
        return ((s.ratingSum * 100) / s.ratingCount, s.ratingCount);
    }

    function getRiderAverageRating(address rider) external view returns (uint256 avgX100, uint256 count) {
        RiderStats storage s = riderStats[rider];
        if (s.ratingCount == 0) return (0, 0);
        return ((s.ratingSum * 100) / s.ratingCount, s.ratingCount);
    }

    function getOrderReviews(uint256 orderId)
        external view
        returns (Review memory merchantReview, Review memory riderReview)
    {
        return (merchantReviews[orderId], riderReviews[orderId]);
    }
}
