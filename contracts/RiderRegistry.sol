// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title RiderRegistry
 * @notice 独立骑手入驻与开工状态注册表合约
 */
contract RiderRegistry {
    struct Rider {
        address account;
        string name;
        string vehicle;
        string serviceArea;
        bool online;
        bool registered;
        uint256 registeredAt;
        uint256 updatedAt;
    }

    mapping(address => Rider) public riders;
    address[] private riderList;
    address[] private onlineRiders;
    // 位置从 1 开始，0 表示不在开工队列中。移除时以末项补位，O(1) 复杂度。
    mapping(address => uint256) private onlineIndex;

    event RiderRegistered(address indexed account, string name, string vehicle, string serviceArea);
    event RiderUpdated(address indexed account, string name, string vehicle, string serviceArea);
    event RiderStatusChanged(address indexed account, bool online);

    modifier onlyRegistered() {
        require(riders[msg.sender].registered, "Not registered");
        _;
    }

    function registerRider(
        string calldata name,
        string calldata vehicle,
        string calldata serviceArea
    ) external {
        require(!riders[msg.sender].registered, "Already registered");
        require(bytes(name).length > 0, "Missing name");
        require(bytes(vehicle).length > 0, "Missing vehicle");

        riders[msg.sender] = Rider({
            account: msg.sender,
            name: name,
            vehicle: vehicle,
            serviceArea: serviceArea,
            online: true,
            registered: true,
            registeredAt: block.timestamp,
            updatedAt: block.timestamp
        });

        riderList.push(msg.sender);
        _addOnline(msg.sender);

        emit RiderRegistered(msg.sender, name, vehicle, serviceArea);
        emit RiderStatusChanged(msg.sender, true);
    }

    function updateRider(
        string calldata name,
        string calldata vehicle,
        string calldata serviceArea
    ) external onlyRegistered {
        require(bytes(name).length > 0, "Missing name");
        require(bytes(vehicle).length > 0, "Missing vehicle");

        Rider storage r = riders[msg.sender];
        r.name = name;
        r.vehicle = vehicle;
        r.serviceArea = serviceArea;
        r.updatedAt = block.timestamp;

        emit RiderUpdated(msg.sender, name, vehicle, serviceArea);
    }

    function setRiderOnline(bool online) external onlyRegistered {
        Rider storage r = riders[msg.sender];
        if (r.online == online) return;

        r.online = online;
        r.updatedAt = block.timestamp;
        if (online) {
            _addOnline(msg.sender);
        } else {
            _removeOnline(msg.sender);
        }

        emit RiderStatusChanged(msg.sender, online);
    }

    function _addOnline(address account) internal {
        if (onlineIndex[account] != 0) return;
        onlineRiders.push(account);
        onlineIndex[account] = onlineRiders.length;
    }

    function _removeOnline(address account) internal {
        uint256 pos = onlineIndex[account];
        if (pos == 0) return;
        uint256 idx = pos - 1;
        uint256 lastIdx = onlineRiders.length - 1;
        if (idx != lastIdx) {
            address lastAddr = onlineRiders[lastIdx];
            onlineRiders[idx] = lastAddr;
            onlineIndex[lastAddr] = pos;
        }
        onlineRiders.pop();
        delete onlineIndex[account];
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

    function isRiderOnline(address account) external view returns (bool) {
        return riders[account].registered && riders[account].online;
    }

    function getRider(address account) external view returns (Rider memory) {
        return riders[account];
    }

    function getRiderCount() external view returns (uint256) {
        return riderList.length;
    }

    function getOnlineRiderCount() external view returns (uint256) {
        return onlineRiders.length;
    }

    function getOnlineRiders(uint256 offset, uint256 limit) external view returns (address[] memory) {
        return _page(onlineRiders, offset, limit);
    }

    function getAllRiders(uint256 offset, uint256 limit) external view returns (address[] memory) {
        return _page(riderList, offset, limit);
    }
}
