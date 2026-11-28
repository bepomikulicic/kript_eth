// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { Ownable2Step } from "@openzeppelin/contracts/access/Ownable2Step.sol";
import { Pausable } from "@openzeppelin/contracts/utils/Pausable.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { Address } from "@openzeppelin/contracts/utils/Address.sol";

/**
 * @title Vault
 * @notice Users deposit and withdraw their own ETH. The owner can pause the vault and cap per-user balances.
 * @dev Wallet-agnostic by design: no tx.origin or extcodesize checks, so msg.sender can be an EOA or a
 * smart contract wallet (e.g. a Safe). ETH is sent with a full-gas call instead of transfer(), whose
 * 2300 gas stipend breaks smart contract wallets with receive logic. The owner can also be a Safe;
 * Ownable2Step requires the new owner to call acceptOwnership(), which proves it can execute transactions.
 */
contract Vault is Ownable2Step, Pausable, ReentrancyGuard {
    /// @notice ETH balance credited to each account.
    mapping(address account => uint256) public balanceOf;

    /// @notice Sum of all credited balances. address(this).balance can only be >= this (forced ETH).
    uint256 public totalDeposits;

    /// @notice Maximum balance a single account may hold. 0 means no limit.
    uint256 public maxDepositPerAccount;

    event Deposited(address indexed account, uint256 amount, uint256 newBalance);
    event Withdrawn(address indexed account, uint256 amount, uint256 newBalance);
    event MaxDepositPerAccountUpdated(uint256 previousMax, uint256 newMax);

    error ZeroAmount();
    error DepositLimitExceeded(uint256 newBalance, uint256 maxDepositPerAccount);
    error InsufficientBalance(uint256 balance, uint256 requested);
    error RenounceOwnershipDisabled();

    constructor(address initialOwner) Ownable(initialOwner) {}

    /// @notice Deposits msg.value into the caller's balance.
    function deposit() external payable whenNotPaused nonReentrant {
        if (msg.value == 0) revert ZeroAmount();

        uint256 newBalance = balanceOf[msg.sender] + msg.value;
        uint256 max = maxDepositPerAccount;
        if (max != 0 && newBalance > max) revert DepositLimitExceeded(newBalance, max);

        balanceOf[msg.sender] = newBalance;
        totalDeposits += msg.value;

        emit Deposited(msg.sender, msg.value, newBalance);
    }

    /// @notice Withdraws `amount` of the caller's balance back to the caller.
    function withdraw(uint256 amount) external whenNotPaused nonReentrant {
        if (amount == 0) revert ZeroAmount();

        uint256 balance = balanceOf[msg.sender];
        if (amount > balance) revert InsufficientBalance(balance, amount);

        // Effects before the external call (checks-effects-interactions).
        uint256 newBalance = balance - amount;
        balanceOf[msg.sender] = newBalance;
        totalDeposits -= amount;

        emit Withdrawn(msg.sender, amount, newBalance);

        Address.sendValue(payable(msg.sender), amount);
    }

    /// @notice Sets the per-account balance cap. 0 removes the limit. Existing balances above the cap are kept.
    function setMaxDepositPerAccount(uint256 newMax) external onlyOwner {
        emit MaxDepositPerAccountUpdated(maxDepositPerAccount, newMax);
        maxDepositPerAccount = newMax;
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @dev Renouncing would leave the vault unable to be unpaused or reconfigured.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceOwnershipDisabled();
    }
}
