// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IMerchantRegistry {
    function isMerchantActive(address account) external view returns (bool);
}

interface IReputationRegistry {
    function recordAccepted(address merchant) external;
    function recordCompleted(address merchant, address rider, bool selfDelivery) external;
    function recordTimeout(address merchant, address rider, bool selfDelivery) external;
    function recordDisputed(address merchant, address rider, bool selfDelivery) external;
    function recordAbandoned(address rider) external;
}

/**
 * @title OrderContract
 * @notice Web3外卖平台核心订单合约
 * @dev 资金托管 → 商家接单 → 骑手配送 / 商家自配送 → 确认收货 → 自动分账
 *
 * 分账规则：
 *   - 餐费：商家 90%，协议 10%
 *   - 配送费：骑手 90%（商家自配送时归商家 90%），协议 10%
 */

contract OrderContract is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ============ 状态变量 ============

    address public owner;              // 协议管理员
    uint256 public constant ABANDON_PENALTY = 50;
    uint256 public riderStake = 0.01 ether;
    uint256 public constant disputeGracePeriod = 72 hours;
    uint256 public constant RECEIPT_WINDOW = 24 hours;
    uint256 public acceptTimeout = 15 minutes;
    uint256 public deliveryTimeout;
    address public merchantRegistry;
    address public reputationRegistry;
    bool public requireRegisteredMerchant;
    uint256 public orderCount;         // 总订单数
    uint256 public protocolFees;       // 累积协议费
    uint256 public constant MERCHANT_SHARE = 90; // 餐费中商家比例(%)
    uint256 public constant RIDER_SHARE = 90;    // 配送费中骑手比例(%)

    // ============ 枚举 ============

    enum OrderStatus {
        Pending,     // 0: 等待商家接单
        Accepted,    // 1: 商家已接单
        Delivering,  // 2: 骑手配送中
        Delivered,   // 3: 已送达，待确认
        Completed,   // 4: 已完成（已分账）
        Cancelled,   // 5: 已取消（退款）
        Disputed     // 6: 争议中
    }

    // ============ 结构体 ============

    struct Order {
        uint256 id;
        address customer;       // 用户
        address payable merchant; // 商家（可收款）
        address payable rider;    // 骑手（可收款）
        address paymentToken;     // 支付代币（address(0) 为原生币）
        uint256 foodAmount;     // 餐费(wei)
        uint256 deliveryFee;    // 配送费(wei)
        uint256 amount;         // 总金额(餐费 + 配送费，wei)
        uint256 timestamp;      // 下单时间
        OrderStatus status;
        uint256 acceptDeadline;   // 接单截止时间（下单时锁定）
        uint256 deliveryDeadline; // 下单时锁定，不受后续改参数影响
        uint256 deliveredAt;
        uint256 lockedStake;
        uint256 compensation;
        uint256 disputedAt;
        bool selfDelivery;        // 是否由商家自配送
        string disputeReason;
        string metadata;        // 订单详情IPFS hash / JSON string
    }

    struct Settlement {
        uint256 merchantAmount;
        uint256 riderAmount;
        uint256 protocolAmount;
        uint256 customerRefund;
    }

    mapping(uint256 => Settlement) public settlements;
    mapping(uint256 => mapping(address => string)) public evidence;
    mapping(address => uint256) public pendingWithdrawals;
    mapping(address => bool) public allowedTokens;
    mapping(address => uint256) public tokenProtocolFees;
    mapping(address => mapping(address => uint256)) public pendingTokenWithdrawals;

    // ============ 映射 ============

    mapping(uint256 => Order) public orders;
    mapping(address => uint256[]) public customerOrders;  // 用户订单列表

    mapping(address => uint256[]) public merchantOrders;
    mapping(address => uint256[]) public riderOrders;
    mapping(address => mapping(uint256 => uint256)) private riderPosition;
    mapping(address => uint256[]) private pendingOrders;
    uint256[] private availableOrders;
    // 一单最多在一个待处理队列中。移除时以末项补位，避免扫描整个平台。
    mapping(uint256 => uint256) private queueIndex;

    function _enqueue(uint256[] storage queue, uint256 id) internal {
        queueIndex[id] = queue.length;
        queue.push(id);
    }

    function _remove(uint256[] storage queue, uint256 id) internal {
        uint256 index = queueIndex[id];
        uint256 last = queue[queue.length - 1];
        queue[index] = last;
        queueIndex[last] = index;
        queue.pop();
        delete queueIndex[id];
    }

    // ============ 事件 ============

    event OrderCreated(uint256 indexed orderId, address indexed customer, uint256 foodAmount, uint256 deliveryFee);
    event OrderAccepted(uint256 indexed orderId, address indexed merchant);
    event RiderStakeUpdated(uint256 amount);
    event RiderStaked(uint256 indexed orderId, address indexed rider, uint256 amount);
    event RiderSlashed(uint256 indexed orderId, address indexed rider, uint256 amount);
    event RiderAbandoned(uint256 indexed orderId, address indexed rider, uint256 returned);
    event RiderAssigned(uint256 indexed orderId, address indexed rider);
    event OrderDelivered(uint256 indexed orderId);
    event OrderCompleted(uint256 indexed orderId, uint256 merchantAmount, uint256 riderAmount, uint256 protocolAmount);
    event DeliveryTimeoutUpdated(uint256 timeout);
    event AcceptTimeoutUpdated(uint256 timeout);
    event MerchantRegistryUpdated(address indexed registry);
    event ReputationRegistryUpdated(address indexed registry);
    event MerchantRegistrationRequirementUpdated(bool required);
    event SelfDeliveryStarted(uint256 indexed orderId, address indexed merchant);
    event OrderTimedOut(uint256 indexed orderId, address indexed triggeredBy);
    event OrderCancelled(uint256 indexed orderId);
    event EvidenceSubmitted(uint256 indexed orderId, address indexed participant, string referenceText);
    event DisputeResolved(uint256 indexed orderId, uint256 refundBps, uint256 customerRefund, bool expired);
    event OrderDisputed(uint256 indexed orderId, string reason);
    event PaymentDeferred(address indexed recipient, uint256 amount);
    event WithdrawalClaimed(address indexed recipient, address indexed to, uint256 amount);
    event AllowedTokenUpdated(address indexed token, bool allowed);
    event TokenOrderCreated(uint256 indexed orderId, address indexed token, address indexed customer, uint256 foodAmount, uint256 deliveryFee);
    event TokenPaymentDeferred(address indexed token, address indexed recipient, uint256 amount);
    event TokenWithdrawalClaimed(address indexed token, address indexed recipient, address indexed to, uint256 amount);
    event TokenFeesWithdrawn(address indexed token, address indexed to, uint256 amount);

    // ============ 修饰器 ============

    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner");
        _;
    }

    modifier onlyCustomer(uint256 _orderId) {
        require(msg.sender == orders[_orderId].customer, "Only customer");
        _;
    }

    modifier onlyMerchant(uint256 _orderId) {
        require(msg.sender == orders[_orderId].merchant, "Only merchant");
        _;
    }

    modifier inStatus(uint256 _orderId, OrderStatus _status) {
        require(orders[_orderId].status == _status, "Invalid order status");
        _;
    }

    // ============ 构造函数 ============

    constructor(uint256 initialTimeout) {
        owner = msg.sender;
        setDeliveryTimeout(initialTimeout);
    }

    function setRiderStake(uint256 amount) external onlyOwner {
        require(amount > 0, "Invalid stake");
        riderStake = amount;
        emit RiderStakeUpdated(amount);
    }

    function setDeliveryTimeout(uint256 timeout) public onlyOwner {
        require(timeout > 0 && timeout <= type(uint64).max, "Invalid timeout");
        deliveryTimeout = timeout;
        emit DeliveryTimeoutUpdated(timeout);
    }

    function setAcceptTimeout(uint256 timeout) external onlyOwner {
        require(timeout > 0 && timeout <= deliveryTimeout, "Invalid accept timeout");
        acceptTimeout = timeout;
        emit AcceptTimeoutUpdated(timeout);
    }

    function setMerchantRegistry(address registry) external onlyOwner {
        if (registry == address(0)) {
            require(!requireRegisteredMerchant, "Disable requirement first");
        }
        merchantRegistry = registry;
        emit MerchantRegistryUpdated(registry);
    }

    function setReputationRegistry(address registry) external onlyOwner {
        reputationRegistry = registry;
        emit ReputationRegistryUpdated(registry);
    }

    function setRequireRegisteredMerchant(bool required) external onlyOwner {
        if (required) {
            require(merchantRegistry != address(0), "Registry not set");
        }
        requireRegisteredMerchant = required;
        emit MerchantRegistrationRequirementUpdated(required);
    }

    function setAllowedToken(address token, bool allowed) external onlyOwner {
        require(token != address(0), "Invalid token");
        allowedTokens[token] = allowed;
        emit AllowedTokenUpdated(token, allowed);
    }

    // 时间流逝不会自动发交易，退款被触发前也必须拦住过期履约操作。
    modifier withinDelivery(uint256 orderId) {
        require(block.timestamp <= orders[orderId].deliveryDeadline, "Delivery expired");
        _;
    }

    // ============ 核心函数 ============

    /**
     * @notice 用户下单，资金托管到合约
     * @param _merchant 商家地址
     * @param _foodAmount 餐费（wei）
     * @param _deliveryFee 配送费（wei）
     * @param _metadata 订单详情（JSON: {items, note}）
     */
    function createOrder(
        address payable _merchant,
        uint256 _foodAmount,
        uint256 _deliveryFee,
        string calldata _metadata
    ) external payable returns (uint256) {
        require(_foodAmount > 0, "Food amount must be > 0");
        require(msg.value == _foodAmount + _deliveryFee, "Incorrect payment");
        return _createOrder(address(0), _merchant, _foodAmount, _deliveryFee, _metadata);
    }

    function createTokenOrder(
        address token,
        address payable _merchant,
        uint256 _foodAmount,
        uint256 _deliveryFee,
        string calldata _metadata
    ) external nonReentrant returns (uint256) {
        require(token != address(0), "Invalid token");
        require(allowedTokens[token], "Token not allowed");
        require(_foodAmount > 0, "Food amount must be > 0");
        uint256 total = _foodAmount + _deliveryFee;
        uint256 beforeBal = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), total);
        require(IERC20(token).balanceOf(address(this)) - beforeBal == total, "Fee-on-transfer unsupported");
        uint256 orderId = _createOrder(token, _merchant, _foodAmount, _deliveryFee, _metadata);
        emit TokenOrderCreated(orderId, token, msg.sender, _foodAmount, _deliveryFee);
        return orderId;
    }

    function _createOrder(
        address paymentToken,
        address payable _merchant,
        uint256 _foodAmount,
        uint256 _deliveryFee,
        string calldata _metadata
    ) internal returns (uint256) {
        require(_merchant != address(0), "Invalid merchant");
        require(_merchant != msg.sender, "Cannot order from yourself");
        if (requireRegisteredMerchant) {
            require(IMerchantRegistry(merchantRegistry).isMerchantActive(_merchant), "Merchant not active");
        }

        orderCount++;
        uint256 orderId = orderCount;
        uint256 effectiveAcceptTimeout = acceptTimeout <= deliveryTimeout ? acceptTimeout : deliveryTimeout;
        uint256 total = _foodAmount + _deliveryFee;

        orders[orderId] = Order({
            id: orderId,
            customer: msg.sender,
            merchant: _merchant,
            rider: payable(address(0)), // 待分配
            paymentToken: paymentToken,
            foodAmount: _foodAmount,
            deliveryFee: _deliveryFee,
            amount: total,
            timestamp: block.timestamp,
            acceptDeadline: block.timestamp + effectiveAcceptTimeout,
            deliveryDeadline: block.timestamp + deliveryTimeout,
            status: OrderStatus.Pending,
            deliveredAt: 0,
            lockedStake: 0,
            compensation: 0,
            disputedAt: 0,
            selfDelivery: false,
            disputeReason: "",
            metadata: _metadata
        });

        customerOrders[msg.sender].push(orderId);
        _enqueue(pendingOrders[_merchant], orderId);

        emit OrderCreated(orderId, msg.sender, _foodAmount, _deliveryFee);
        return orderId;
    }

    /**
     * @notice 商家接单
     */
    function acceptOrder(uint256 _orderId)
        external
        onlyMerchant(_orderId)
        inStatus(_orderId, OrderStatus.Pending)
        withinDelivery(_orderId)
    {
        require(block.timestamp <= orders[_orderId].acceptDeadline, "Accept expired");
        orders[_orderId].status = OrderStatus.Accepted;
        _remove(pendingOrders[msg.sender], _orderId);
        merchantOrders[msg.sender].push(_orderId);
        _enqueue(availableOrders, _orderId);
        if (reputationRegistry != address(0)) {
            IReputationRegistry(reputationRegistry).recordAccepted(msg.sender);
        }
        emit OrderAccepted(_orderId, msg.sender);
    }

    /**
     * @notice 商家自配送（跳过骑手抢单与质押）
     */
    function startSelfDelivery(uint256 orderId)
        external
        onlyMerchant(orderId)
        inStatus(orderId, OrderStatus.Accepted)
        withinDelivery(orderId)
    {
        Order storage order = orders[orderId];
        _remove(availableOrders, orderId);
        order.selfDelivery = true;
        order.rider = order.merchant;
        order.status = OrderStatus.Delivering;
        emit SelfDeliveryStarted(orderId, msg.sender);
    }

    /**
     * @notice 骑手自主抢单（任何人都可以调，先到先得）
     * @dev 商家接单后状态变为 Accepted，骑手调此函数抢单
     */
    function claimOrder(uint256 _orderId)
        external payable
        inStatus(_orderId, OrderStatus.Accepted)
        withinDelivery(_orderId)
    {
        Order storage order = orders[_orderId];
        require(msg.sender != order.customer, "Customer cannot be rider");
        require(msg.sender != order.merchant, "Merchant cannot be rider");

        require(msg.value == riderStake, "Incorrect stake");
        _remove(availableOrders, _orderId);
        // 重抢时把旧记录移到第一页，不追加重复订单。位置从 1 开始，0 表示首次抢单。
        uint256[] storage history = riderOrders[msg.sender];
        uint256 position = riderPosition[msg.sender][_orderId];
        if (position != 0) {
            uint256 tail = history[history.length - 1];
            history[position - 1] = tail;
            riderPosition[msg.sender][tail] = position;
            history.pop();
        }
        history.push(_orderId);
        riderPosition[msg.sender][_orderId] = history.length;
        order.lockedStake = msg.value;
        order.rider = payable(msg.sender);
        emit RiderStaked(_orderId, msg.sender, msg.value);
        order.status = OrderStatus.Delivering;
        emit RiderAssigned(_orderId, msg.sender);
    }

    function abandonOrder(uint256 orderId)
        external nonReentrant inStatus(orderId, OrderStatus.Delivering) withinDelivery(orderId)
    {
        Order storage order = orders[orderId];
        require(!order.selfDelivery, "Self-delivery cannot abandon");
        require(msg.sender == order.rider, "Only assigned rider");
        uint256 stake = order.lockedStake;
        uint256 penalty = _portion(stake, ABANDON_PENALTY * 100);
        order.lockedStake = 0;
        order.compensation += penalty;
        order.rider = payable(address(0));
        order.status = OrderStatus.Accepted;
        _enqueue(availableOrders, orderId);
        emit RiderSlashed(orderId, msg.sender, penalty);
        emit RiderAbandoned(orderId, msg.sender, stake - penalty);
        if (reputationRegistry != address(0)) {
            IReputationRegistry(reputationRegistry).recordAbandoned(msg.sender);
        }
        _pay(order.customer, penalty);
        _pay(msg.sender, stake - penalty);
    }

    /**
     * @notice 骑手确认送达
     */
    function confirmDelivery(uint256 _orderId)
        external
        inStatus(_orderId, OrderStatus.Delivering)
        withinDelivery(_orderId)
    {
        require(msg.sender == orders[_orderId].rider, "Only assigned rider");
        orders[_orderId].status = OrderStatus.Delivered;
        orders[_orderId].deliveredAt = block.timestamp;
        emit OrderDelivered(_orderId);
    }

    /**
     * @notice 用户确认收货 → 自动分账
     * @dev 商家获得餐费的 90%，骑手获得配送费的 90%，余款计入协议费。
     */
    function confirmReceipt(uint256 _orderId)
        external
        nonReentrant
        onlyCustomer(_orderId)
        inStatus(_orderId, OrderStatus.Delivered)
    {
        Order storage order = orders[_orderId];
        order.status = OrderStatus.Completed;
        _settleOrder(order, 0);
    }

    /// @notice 送达后留满 24 小时申诉期，任何人都可代为触发原有分账。
    function settleUnconfirmed(uint256 orderId) external nonReentrant inStatus(orderId, OrderStatus.Delivered) {
        Order storage order = orders[orderId];
        require(block.timestamp > order.deliveredAt + RECEIPT_WINDOW, "Receipt window open");
        order.status = OrderStatus.Completed;
        _settleOrder(order, 0);
    }

    /**
     * @notice 用户取消订单（仅在Pending状态可取消）
     */
    function cancelOrder(uint256 _orderId)
        external
        nonReentrant
        onlyCustomer(_orderId)
        inStatus(_orderId, OrderStatus.Pending)
    {
        address merchant = orders[_orderId].merchant;
        _remove(pendingOrders[merchant], _orderId);
        merchantOrders[merchant].push(_orderId); // 保留接单前取消的商家历史
        _cancelAndRefund(orders[_orderId]);
    }

    function claimTimeoutRefund(uint256 orderId) external nonReentrant {
        Order storage order = orders[orderId];
        require(
            order.status == OrderStatus.Pending ||
            order.status == OrderStatus.Accepted ||
            order.status == OrderStatus.Delivering,
            "Invalid order status"
        );
        if (order.status == OrderStatus.Pending) {
            require(block.timestamp > order.acceptDeadline, "Not timed out");
            _remove(pendingOrders[order.merchant], orderId);
            merchantOrders[order.merchant].push(orderId);
        } else {
            require(block.timestamp > order.deliveryDeadline, "Not timed out");
            if (order.status == OrderStatus.Accepted) {
                _remove(availableOrders, orderId);
            }
        }
        emit OrderTimedOut(orderId, msg.sender);
        if (reputationRegistry != address(0)) {
            IReputationRegistry(reputationRegistry).recordTimeout(order.merchant, order.rider, order.selfDelivery);
        }
        _cancelAndRefund(order);
    }

    function _cancelAndRefund(Order storage order) internal {
        // 只有未送达超时从 Delivering 直接取消且存在骑手质押时罚没。争议即使全退，也不扣骑手质押。
        uint256 stake = order.lockedStake;
        bool slash = order.status == OrderStatus.Delivering && stake > 0;
        order.lockedStake = 0;
        if (slash) {
            order.compensation += stake;
            emit RiderSlashed(order.id, order.rider, stake);
        }
        order.status = OrderStatus.Cancelled;
        settlements[order.id].customerRefund = order.amount;
        emit OrderCancelled(order.id);

        if (order.paymentToken == address(0)) {
            _pay(order.customer, order.amount + (slash ? stake : 0));
            if (!slash) _pay(order.rider, stake);
        } else {
            _payToken(order.paymentToken, order.customer, order.amount);
            if (slash) _pay(order.customer, stake);
            else _pay(order.rider, stake);
        }
    }

    /**
     * @notice 发起争议
     */
    function disputeOrder(uint256 _orderId, string calldata _reason)
        external
    {
        Order storage order = orders[_orderId];
        require(
            msg.sender == order.customer ||
            msg.sender == order.merchant ||
            msg.sender == order.rider,
            "Not a participant"
        );
        require(
            order.status == OrderStatus.Accepted ||
            order.status == OrderStatus.Delivering ||
            order.status == OrderStatus.Delivered,
            "Cannot dispute at this stage"
        );

        if (order.status == OrderStatus.Delivered) {
            require(block.timestamp <= order.deliveredAt + RECEIPT_WINDOW, "Receipt window closed");
        } else {
            require(block.timestamp <= order.deliveryDeadline, "Delivery expired");
        }
        require(bytes(_reason).length != 0, "Missing reason");
        if (order.status == OrderStatus.Accepted) _remove(availableOrders, _orderId);
        order.disputedAt = block.timestamp;
        order.disputeReason = _reason;
        order.status = OrderStatus.Disputed;
        if (reputationRegistry != address(0)) {
            IReputationRegistry(reputationRegistry).recordDisputed(order.merchant, order.rider, order.selfDelivery);
        }
        emit OrderDisputed(_orderId, _reason);
    }

    /// @notice 仅提交非敏感凭据引用，旧版本可从事件追溯。
    function submitEvidence(uint256 orderId, string calldata referenceText)
        external inStatus(orderId, OrderStatus.Disputed)
    {
        Order storage order = orders[orderId];
        require(msg.sender == order.customer || msg.sender == order.merchant || msg.sender == order.rider,
            "Not a participant");
        require(block.timestamp <= order.disputedAt + disputeGracePeriod, "Dispute expired");
        require(bytes(referenceText).length != 0, "Missing evidence");
        evidence[orderId][msg.sender] = referenceText;
        emit EvidenceSubmitted(orderId, msg.sender, referenceText);
    }

    function resolveDispute(uint256 orderId, uint256 refundBps)
        external nonReentrant onlyOwner inStatus(orderId, OrderStatus.Disputed)
    {
        Order storage order = orders[orderId];
        require(block.timestamp <= order.disputedAt + disputeGracePeriod, "Dispute expired");
        require(refundBps <= 10000, "Invalid refund bps");
        if (refundBps == 10000) {
            _cancelAndRefund(order);
        } else {
            order.status = OrderStatus.Completed;
            _settleOrder(order, refundBps);
        }
        emit DisputeResolved(orderId, refundBps, settlements[orderId].customerRefund, false);
    }

    function claimStaleDispute(uint256 orderId)
        external nonReentrant onlyCustomer(orderId) inStatus(orderId, OrderStatus.Disputed)
    {
        Order storage order = orders[orderId];
        require(block.timestamp > order.disputedAt + disputeGracePeriod, "Dispute still open");
        _cancelAndRefund(order);
        emit DisputeResolved(orderId, 10000, order.amount, true);
    }

    // 先拆商和余数，避免在乘比例时放大完整本金。
    function _portion(uint256 value, uint256 bps) internal pure returns (uint256) {
        return (value / 10000) * bps + (value % 10000) * bps / 10000;
    }

    function _settleOrder(Order storage order, uint256 refundBps) internal {
        uint256 refund = _portion(order.amount, refundBps);
        uint256 foodRefund = _portion(order.foodAmount, refundBps);
        // 总退款只取整一次。餐费退款向下取整，剩下的退款从配送费扣。
        uint256 deliveryLeft = order.deliveryFee - (refund - foodRefund);
        uint256 merchantAmount = _portion(order.foodAmount - foodRefund, MERCHANT_SHARE * 100);
        uint256 riderAmount;
        if (order.selfDelivery) {
            merchantAmount += _portion(deliveryLeft, RIDER_SHARE * 100);
        } else if (order.rider == address(0)) {
            refund += deliveryLeft;
        } else {
            riderAmount = _portion(deliveryLeft, RIDER_SHARE * 100);
        }

        uint256 protocolAmount = order.amount - refund - merchantAmount - riderAmount;
        settlements[order.id] = Settlement(merchantAmount, riderAmount, protocolAmount, refund);
        uint256 stake = order.lockedStake;
        order.lockedStake = 0;
        address token = order.paymentToken;
        if (token == address(0)) {
            protocolFees += protocolAmount;
        } else {
            tokenProtocolFees[token] += protocolAmount;
        }
        if (reputationRegistry != address(0)) {
            IReputationRegistry(reputationRegistry).recordCompleted(order.merchant, order.rider, order.selfDelivery);
        }
        emit OrderCompleted(order.id, merchantAmount, riderAmount, protocolAmount);
        if (token == address(0)) {
            _pay(order.merchant, merchantAmount);
            if (!order.selfDelivery) _pay(order.rider, riderAmount + stake);
            _pay(order.customer, refund);
        } else {
            _payToken(token, order.merchant, merchantAmount);
            if (!order.selfDelivery) {
                _payToken(token, order.rider, riderAmount);
                _pay(order.rider, stake);
            }
            _payToken(token, order.customer, refund);
        }
    }

    function _pay(address recipient, uint256 amount) internal {
        if (amount == 0) return;
        // 限制推送 gas 防止恶意合约消耗主交易 gas；失败时记入待提现余额，不阻塞订单结算或退款。
        (bool success, ) = recipient.call{value: amount, gas: 30000}("");
        if (!success) {
            pendingWithdrawals[recipient] += amount;
            emit PaymentDeferred(recipient, amount);
        }
    }

    function _payToken(address token, address recipient, uint256 amount) internal {
        if (amount == 0) return;
        (bool success, bytes memory data) = token.call(
            abi.encodeWithSelector(IERC20.transfer.selector, recipient, amount)
        );
        if (!success || (data.length != 0 && !(data.length == 32 && abi.decode(data, (bool))))) {
            pendingTokenWithdrawals[token][recipient] += amount;
            emit TokenPaymentDeferred(token, recipient, amount);
        }
    }

    function withdraw(address payable to) external nonReentrant {
        require(to != address(0), "Invalid address");
        uint256 amount = pendingWithdrawals[msg.sender];
        require(amount > 0, "Nothing to withdraw");
        pendingWithdrawals[msg.sender] = 0;
        (bool success, ) = to.call{value: amount}("");
        require(success, "Withdraw failed");
        emit WithdrawalClaimed(msg.sender, to, amount);
    }

    function withdrawToken(address token, address to) external nonReentrant {
        require(token != address(0) && to != address(0), "Invalid address");
        uint256 amount = pendingTokenWithdrawals[token][msg.sender];
        require(amount > 0, "Nothing to withdraw");
        pendingTokenWithdrawals[token][msg.sender] = 0;
        IERC20(token).safeTransfer(to, amount);
        emit TokenWithdrawalClaimed(token, msg.sender, to, amount);
    }

    /**
     * @notice 提取协议费
     */
    function withdrawFees(address payable _to) external onlyOwner nonReentrant {
        require(_to != address(0), "Invalid address");
        uint256 amount = protocolFees;
        require(amount > 0, "No fees to withdraw");
        protocolFees = 0;
        (bool success, ) = _to.call{value: amount}("");
        require(success, "Withdraw failed");
    }

    function withdrawTokenFees(address token, address to) external onlyOwner nonReentrant {
        require(token != address(0) && to != address(0), "Invalid address");
        uint256 amount = tokenProtocolFees[token];
        require(amount > 0, "No fees to withdraw");
        tokenProtocolFees[token] = 0;
        IERC20(token).safeTransfer(to, amount);
        emit TokenFeesWithdrawn(token, to, amount);
    }

    // ============ 查询函数 ============

    function getOrder(uint256 _orderId) external view returns (Order memory) {
        return orders[_orderId];
    }

    function getOrderParticipants(uint256 orderId)
        external view
        returns (address customer, address merchant, address rider, uint8 status, bool selfDelivery)
    {
        Order storage o = orders[orderId];
        return (o.customer, o.merchant, o.rider, uint8(o.status), o.selfDelivery);
    }

    function getCustomerOrders(address _customer) external view returns (uint256[] memory) {
        return customerOrders[_customer];
    }

    function getCustomerOrdersPage(address customer, uint256 offset, uint256 limit)
        external view returns (uint256[] memory)
    {
        return _page(customerOrders[customer], offset, limit);
    }

    // 从数组末端开始。先减 offset，再裁剪 limit，防止 offset + limit 溢出。
    function _page(uint256[] storage ids, uint256 offset, uint256 limit)
        internal view returns (uint256[] memory result)
    {
        if (offset >= ids.length || limit == 0) return new uint256[](0);
        uint256 end = ids.length - offset;
        uint256 size = limit < end ? limit : end;
        result = new uint256[](size);
        for (uint256 i; i < size; ++i) result[i] = ids[end - 1 - i];
    }

    function getMerchantOrders(address merchant, uint256 offset, uint256 limit)
        external view returns (uint256[] memory)
    {
        return _page(merchantOrders[merchant], offset, limit);
    }

    function getPendingOrders(address merchant, uint256 offset, uint256 limit)
        external view returns (uint256[] memory)
    {
        return _page(pendingOrders[merchant], offset, limit);
    }

    function getRiderOrders(address rider, uint256 offset, uint256 limit)
        external view returns (uint256[] memory)
    {
        return _page(riderOrders[rider], offset, limit);
    }

    function getAvailableOrders(uint256 offset, uint256 limit) external view returns (uint256[] memory) {
        return _page(availableOrders, offset, limit);
    }

    function getFoodProtocolFee() external pure returns (uint256) {
        return 100 - MERCHANT_SHARE;
    }

    function getDeliveryProtocolFee() external pure returns (uint256) {
        return 100 - RIDER_SHARE;
    }
}
