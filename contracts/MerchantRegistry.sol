// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title MerchantRegistry
 * @notice 独立商家注册与链上菜单目录合约
 */
contract MerchantRegistry {
    struct Merchant {
        address account;
        string name;
        string category;
        string description;
        uint256 defaultDeliveryFee;
        string menuURI;
        bool active;
        bool registered;
        uint256 registeredAt;
        uint256 updatedAt;
    }

    mapping(address => Merchant) public merchants;
    address[] private merchantList;
    address[] private activeMerchants;
    // 位置从 1 开始，0 表示不在活跃队列中。移除时用末项补位，O(1) 复杂度。
    mapping(address => uint256) private activeIndex;

    event MerchantRegistered(address indexed account, string name, string category);
    event MerchantUpdated(address indexed account, string name, string category);
    event MerchantStatusChanged(address indexed account, bool active);

    modifier onlyRegistered() {
        require(merchants[msg.sender].registered, "Not registered");
        _;
    }

    function registerMerchant(
        string calldata name,
        string calldata category,
        string calldata description,
        uint256 defaultDeliveryFee,
        string calldata menuURI
    ) external {
        require(!merchants[msg.sender].registered, "Already registered");
        require(bytes(name).length > 0, "Missing name");
        require(bytes(menuURI).length > 0, "Missing menu");

        merchants[msg.sender] = Merchant({
            account: msg.sender,
            name: name,
            category: category,
            description: description,
            defaultDeliveryFee: defaultDeliveryFee,
            menuURI: menuURI,
            active: true,
            registered: true,
            registeredAt: block.timestamp,
            updatedAt: block.timestamp
        });

        merchantList.push(msg.sender);
        _addActive(msg.sender);

        emit MerchantRegistered(msg.sender, name, category);
        emit MerchantStatusChanged(msg.sender, true);
    }

    function updateMerchant(
        string calldata name,
        string calldata category,
        string calldata description,
        uint256 defaultDeliveryFee,
        string calldata menuURI
    ) external onlyRegistered {
        require(bytes(name).length > 0, "Missing name");
        require(bytes(menuURI).length > 0, "Missing menu");

        Merchant storage m = merchants[msg.sender];
        m.name = name;
        m.category = category;
        m.description = description;
        m.defaultDeliveryFee = defaultDeliveryFee;
        m.menuURI = menuURI;
        m.updatedAt = block.timestamp;

        emit MerchantUpdated(msg.sender, name, category);
    }

    function setMerchantActive(bool active) external onlyRegistered {
        Merchant storage m = merchants[msg.sender];
        if (m.active == active) return;

        m.active = active;
        m.updatedAt = block.timestamp;
        if (active) {
            _addActive(msg.sender);
        } else {
            _removeActive(msg.sender);
        }

        emit MerchantStatusChanged(msg.sender, active);
    }

    function _addActive(address account) internal {
        if (activeIndex[account] != 0) return;
        activeMerchants.push(account);
        activeIndex[account] = activeMerchants.length;
    }

    function _removeActive(address account) internal {
        uint256 pos = activeIndex[account];
        if (pos == 0) return;
        uint256 idx = pos - 1;
        uint256 lastIdx = activeMerchants.length - 1;
        if (idx != lastIdx) {
            address lastAddr = activeMerchants[lastIdx];
            activeMerchants[idx] = lastAddr;
            activeIndex[lastAddr] = pos;
        }
        activeMerchants.pop();
        delete activeIndex[account];
    }

    function _page(address[] storage list, uint256 offset, uint256 limit)
        internal view returns (address[] memory result)
    {
        if (offset >= list.length || limit == 0) return new address[](0);
        uint256 end = list.length - offset;
        uint256 size = limit < end ? limit : end;
        result = new address[](size);
        for (uint256 i; i < size; ++i) {
            result[i] = list[end - 1 - i];
        }
    }

    function isMerchantActive(address account) external view returns (bool) {
        return merchants[account].registered && merchants[account].active;
    }

    function getMerchant(address account) external view returns (Merchant memory) {
        return merchants[account];
    }

    function getMerchantCount() external view returns (uint256) {
        return merchantList.length;
    }

    function getActiveMerchantCount() external view returns (uint256) {
        return activeMerchants.length;
    }

    function getActiveMerchants(uint256 offset, uint256 limit) external view returns (address[] memory) {
        return _page(activeMerchants, offset, limit);
    }

    function getAllMerchants(uint256 offset, uint256 limit) external view returns (address[] memory) {
        return _page(merchantList, offset, limit);
    }
}
