// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

error InsufficientFunds(uint256 available, uint256 required);

contract Vault {
    mapping(address => uint256) public balances;
    uint256 public immutable minDeposit = 1 gwei;
    uint256 public constant LOCK_TIME = 7 days;

    event Deposited(address indexed sender, uint256 amount);

    function withdraw(uint256 amount) external {
        uint256 bal = balances[msg.sender];
        if (bal < amount) revert InsufficientFunds(bal, amount);
        unchecked {
            balances[msg.sender] = bal - amount;
        }
    }
}
