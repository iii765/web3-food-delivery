// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IOrderParticipants {
    function getOrderParticipants(uint256 orderId)
        external view
        returns (address customer, address merchant, address rider, uint8 status, bool selfDelivery);
}

/**
 * @title DeliveryVault
 * @notice 独立的端到端加密配送信息保管合约，链上仅存密文与各参与方信封密钥
 */
contract DeliveryVault {
    address public owner;
    address public orderContract;

    mapping(address => bytes) public encryptionKeys;
    mapping(uint256 => string) public encryptedPayloads;
    mapping(uint256 => mapping(address => string)) public encryptedOrderKeys;

    event OrderContractUpdated(address indexed orderContract);
    event EncryptionKeyRegistered(address indexed account, bytes publicKey);
    event DeliveryPayloadStored(uint256 indexed orderId, address indexed customer, address indexed merchant);
    event RiderKeyShared(uint256 indexed orderId, address indexed rider, address indexed sharedBy);

    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner");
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

    function registerEncryptionKey(bytes calldata publicKey) external {
        require(publicKey.length >= 32 && publicKey.length <= 256, "Invalid public key");
        encryptionKeys[msg.sender] = publicKey;
        emit EncryptionKeyRegistered(msg.sender, publicKey);
    }

    function storeDeliveryPayload(
        uint256 orderId,
        string calldata ciphertext,
        string calldata customerWrappedKey,
        string calldata merchantWrappedKey
    ) external {
        require(orderContract != address(0), "Order contract not set");
        (address customer, address merchant, , uint8 status, ) =
            IOrderParticipants(orderContract).getOrderParticipants(orderId);

        require(msg.sender == customer, "Only customer");
        require(status <= 2, "Order cannot update payload");
        require(bytes(ciphertext).length > 0, "Empty ciphertext");
        require(bytes(customerWrappedKey).length > 0, "Empty customer key");
        require(bytes(merchantWrappedKey).length > 0, "Empty merchant key");

        encryptedPayloads[orderId] = ciphertext;
        encryptedOrderKeys[orderId][customer] = customerWrappedKey;
        encryptedOrderKeys[orderId][merchant] = merchantWrappedKey;
        emit DeliveryPayloadStored(orderId, customer, merchant);
    }

    function shareKeyWithRider(
        uint256 orderId,
        address rider,
        string calldata riderWrappedKey
    ) external {
        require(orderContract != address(0), "Order contract not set");
        (address customer, address merchant, address assignedRider, uint8 status, bool selfDelivery) =
            IOrderParticipants(orderContract).getOrderParticipants(orderId);

        require(msg.sender == customer || msg.sender == merchant, "Not authorized");
        require(status == 2, "Order not delivering");
        require(!selfDelivery && assignedRider != address(0) && rider == assignedRider, "Invalid rider");
        require(bytes(encryptedPayloads[orderId]).length > 0, "No payload stored");
        require(bytes(riderWrappedKey).length > 0, "Empty rider key");

        encryptedOrderKeys[orderId][rider] = riderWrappedKey;
        emit RiderKeyShared(orderId, rider, msg.sender);
    }

    function getEncryptionKey(address account) external view returns (bytes memory) {
        return encryptionKeys[account];
    }

    function hasEncryptionKey(address account) external view returns (bool) {
        return encryptionKeys[account].length > 0;
    }

    function getDeliveryAccess(uint256 orderId, address participant)
        external view
        returns (string memory ciphertext, string memory wrappedKey)
    {
        return (encryptedPayloads[orderId], encryptedOrderKeys[orderId][participant]);
    }
}
