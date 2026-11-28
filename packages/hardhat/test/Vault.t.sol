// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import { Test } from "forge-std/Test.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { Pausable } from "@openzeppelin/contracts/utils/Pausable.sol";
import { Vault } from "../contracts/Vault.sol";

/// @dev Minimal smart contract wallet whose receive() needs more than the 2300 gas stipend (like a Safe with a guard).
contract GasHungryWallet {
    uint256 public received;

    function deposit(Vault vault) external payable {
        vault.deposit{ value: msg.value }();
    }

    function withdraw(Vault vault, uint256 amount) external {
        vault.withdraw(amount);
    }

    receive() external payable {
        received += msg.value;
    }
}

contract VaultFuzzTest is Test {
    Vault internal vault;
    address internal owner = makeAddr("owner");

    function setUp() public {
        vault = new Vault(owner);
    }

    function testFuzz_DepositThenWithdraw(address user, uint96 depositAmount, uint96 withdrawAmount) public {
        vm.assume(user != address(0) && user.code.length == 0 && uint160(user) > 0xff);
        vm.assume(user != address(vault) && user != address(vm));
        depositAmount = uint96(bound(depositAmount, 1, type(uint96).max));
        withdrawAmount = uint96(bound(withdrawAmount, 1, depositAmount));

        vm.deal(user, depositAmount);
        vm.startPrank(user);
        vault.deposit{ value: depositAmount }();
        vault.withdraw(withdrawAmount);
        vm.stopPrank();

        assertEq(vault.balanceOf(user), uint256(depositAmount) - withdrawAmount);
        assertEq(vault.totalDeposits(), uint256(depositAmount) - withdrawAmount);
        assertEq(user.balance, withdrawAmount);
    }

    function testFuzz_CannotWithdrawMoreThanBalance(uint96 depositAmount, uint256 withdrawAmount) public {
        depositAmount = uint96(bound(depositAmount, 1, type(uint96).max));
        withdrawAmount = bound(withdrawAmount, uint256(depositAmount) + 1, type(uint256).max);
        address user = makeAddr("user");

        vm.deal(user, depositAmount);
        vm.startPrank(user);
        vault.deposit{ value: depositAmount }();
        vm.expectRevert(abi.encodeWithSelector(Vault.InsufficientBalance.selector, depositAmount, withdrawAmount));
        vault.withdraw(withdrawAmount);
        vm.stopPrank();
    }

    function testFuzz_CapIsEnforced(uint96 cap, uint96 amount) public {
        cap = uint96(bound(cap, 1, type(uint96).max));
        amount = uint96(bound(amount, 1, type(uint96).max));
        address user = makeAddr("user");

        vm.prank(owner);
        vault.setMaxDepositPerAccount(cap);

        vm.deal(user, amount);
        vm.prank(user);
        if (amount > cap) {
            vm.expectRevert(abi.encodeWithSelector(Vault.DepositLimitExceeded.selector, amount, cap));
        }
        vault.deposit{ value: amount }();
    }

    function testFuzz_NonOwnerCannotAdmin(address caller) public {
        vm.assume(caller != owner);

        bytes memory unauthorized = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller);
        vm.startPrank(caller);
        vm.expectRevert(unauthorized);
        vault.pause();
        vm.expectRevert(unauthorized);
        vault.unpause();
        vm.expectRevert(unauthorized);
        vault.setMaxDepositPerAccount(1);
        vm.expectRevert(unauthorized);
        vault.transferOwnership(caller);
        vm.stopPrank();
    }

    function testFuzz_PauseBlocksUsers(uint96 amount) public {
        amount = uint96(bound(amount, 1, type(uint96).max));
        address user = makeAddr("user");
        vm.deal(user, amount);
        vm.prank(user);
        vault.deposit{ value: amount }();

        vm.prank(owner);
        vault.pause();

        vm.startPrank(user);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.deposit{ value: 0 }();
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.withdraw(amount);
        vm.stopPrank();
    }

    function test_SmartContractWalletCanDepositAndWithdraw() public {
        GasHungryWallet wallet = new GasHungryWallet();
        vm.deal(address(this), 1 ether);

        wallet.deposit{ value: 1 ether }(vault);
        assertEq(vault.balanceOf(address(wallet)), 1 ether);

        wallet.withdraw(vault, 1 ether);
        assertEq(wallet.received(), 1 ether);
        assertEq(vault.totalDeposits(), 0);
    }

    function test_SmartContractWalletCanBeOwner() public {
        GasHungryWallet wallet = new GasHungryWallet();

        vm.prank(owner);
        vault.transferOwnership(address(wallet));
        vm.prank(address(wallet));
        vault.acceptOwnership();

        assertEq(vault.owner(), address(wallet));
        vm.prank(address(wallet));
        vault.pause();
        assertTrue(vault.paused());
    }
}

/// @dev Drives random deposit/withdraw/admin sequences and tracks the expected accounting.
contract VaultHandler is Test {
    Vault public immutable vault;
    address public immutable owner;
    address[] public actors;
    uint256 public ghostTotal;

    constructor(Vault vault_, address owner_) {
        vault = vault_;
        owner = owner_;
        for (uint256 i = 0; i < 4; i++) {
            actors.push(makeAddr(string.concat("actor", vm.toString(i))));
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function deposit(uint256 actorSeed, uint256 amount) external {
        if (vault.paused()) return;
        address actor = actors[actorSeed % actors.length];
        amount = bound(amount, 1, 100 ether);
        uint256 max = vault.maxDepositPerAccount();
        if (max != 0 && vault.balanceOf(actor) + amount > max) return;

        vm.deal(actor, amount);
        vm.prank(actor);
        vault.deposit{ value: amount }();
        ghostTotal += amount;
    }

    function withdraw(uint256 actorSeed, uint256 amount) external {
        if (vault.paused()) return;
        address actor = actors[actorSeed % actors.length];
        uint256 balance = vault.balanceOf(actor);
        if (balance == 0) return;
        amount = bound(amount, 1, balance);

        vm.prank(actor);
        vault.withdraw(amount);
        ghostTotal -= amount;
    }

    function togglePause() external {
        vm.prank(owner);
        if (vault.paused()) vault.unpause();
        else vault.pause();
    }

    function setCap(uint256 cap) external {
        vm.prank(owner);
        vault.setMaxDepositPerAccount(bound(cap, 0, 200 ether));
    }
}

contract VaultInvariantTest is Test {
    Vault internal vault;
    VaultHandler internal handler;
    address internal owner = makeAddr("owner");

    function setUp() public {
        vault = new Vault(owner);
        handler = new VaultHandler(vault, owner);
        targetContract(address(handler));
    }

    function invariant_TotalDepositsMatchesGhost() public view {
        assertEq(vault.totalDeposits(), handler.ghostTotal());
    }

    function invariant_TotalDepositsEqualsSumOfBalances() public view {
        uint256 sum;
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            sum += vault.balanceOf(handler.actors(i));
        }
        assertEq(sum, vault.totalDeposits());
    }

    function invariant_VaultIsSolvent() public view {
        assertGe(address(vault).balance, vault.totalDeposits());
    }

    function invariant_OwnerNeverChanges() public view {
        assertEq(vault.owner(), owner);
    }
}
