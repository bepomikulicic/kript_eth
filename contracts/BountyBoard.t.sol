// SPDX-License-Identifier: MIT
pragma solidity ^0.8.39;

import {Test} from "forge-std/Test.sol";
import {BountyBoard} from "./BountyBoard.sol";

contract BountyBoardTest is Test {
  BountyBoard board;
  address organizer = address(0xA11CE);
  address reporter = address(0xB0B);
  address platform = address(0xFEE);

  function setUp() public {
    board = new BountyBoard(payable(platform));
    vm.deal(organizer, 10 ether);
  }

  function _create() internal returns (uint256) {
    vm.prank(organizer);
    return board.createBounty{value: 1.05 ether}("https://example.test/bounty/1", uint64(block.timestamp + 1 days), 1 ether);
  }

  function test_CreateEscrowsReward() public {
    uint256 id = _create();
    (address owner, uint256 reward, uint64 deadline, BountyBoard.Status status, string memory uri) = board.bounties(id);
    assertEq(owner, organizer);
    assertEq(reward, 1 ether);
    assertEq(deadline, block.timestamp + 1 days);
    assertEq(uint256(status), uint256(BountyBoard.Status.Open));
    assertEq(uri, "https://example.test/bounty/1");
    assertEq(address(board).balance, 1.05 ether);
    assertEq(board.escrowedFees(id), 0.05 ether);
  }

  function test_RejectsEmptyReward() public {
    vm.expectRevert(BountyBoard.InvalidReward.selector);
    board.createBounty("uri", uint64(block.timestamp + 1), 0);
  }

  function test_RejectsWrongDeposit() public {
    vm.prank(organizer);
    vm.expectRevert(BountyBoard.InvalidFunding.selector);
    board.createBounty{value: 1 ether}("uri", uint64(block.timestamp + 1 days), 1 ether);
  }

  function test_OnlyOrganizerCanAward() public {
    uint256 id = _create();
    vm.expectRevert(BountyBoard.NotOrganizer.selector);
    board.award(id, payable(reporter));
  }

  function test_OrganizerCannotAwardSelf() public {
    uint256 id = _create();
    vm.prank(organizer);
    vm.expectRevert(BountyBoard.InvalidRecipient.selector);
    board.award(id, payable(organizer));
  }

  function test_AwardPaysOnce() public {
    uint256 id = _create();
    vm.prank(organizer);
    board.award(id, payable(reporter));
    assertEq(reporter.balance, 1 ether);
    assertEq(platform.balance, 0.05 ether);
    assertEq(board.escrowedFees(id), 0);
    assertEq(address(board).balance, 0);
    vm.prank(organizer);
    vm.expectRevert(BountyBoard.BountyClosed.selector);
    board.award(id, payable(reporter));
  }

  function test_RefundAfterDeadline() public {
    uint256 id = _create();
    vm.prank(organizer);
    vm.expectRevert(BountyBoard.DeadlineNotPassed.selector);
    board.refund(id);
    vm.warp(block.timestamp + 1 days + 1);
    vm.prank(organizer);
    board.refund(id);
    assertEq(organizer.balance, 10 ether);
    assertEq(platform.balance, 0);
    assertEq(address(board).balance, 0);
  }

  function test_CannotAwardAfterDeadline() public {
    uint256 id = _create();
    vm.warp(block.timestamp + 1 days + 1);
    vm.prank(organizer);
    vm.expectRevert(BountyBoard.DeadlinePassed.selector);
    board.award(id, payable(reporter));
  }

  function test_StopKeepsRewardForExistingReport() public {
    uint256 id = _create();
    vm.expectRevert(BountyBoard.NotOrganizer.selector);
    board.stop(id);

    vm.prank(organizer);
    board.stop(id);
    (,,, BountyBoard.Status status,) = board.bounties(id);
    assertEq(uint256(status), uint256(BountyBoard.Status.Stopped));
    assertEq(address(board).balance, 1.05 ether);

    vm.prank(organizer);
    vm.expectRevert(BountyBoard.BountyClosed.selector);
    board.stop(id);

    vm.prank(organizer);
    board.award(id, payable(reporter));
    assertEq(reporter.balance, 1 ether);
  }

  function test_StoppedBountyCanBeRefundedAfterDeadline() public {
    uint256 id = _create();
    vm.prank(organizer);
    board.stop(id);
    vm.prank(organizer);
    vm.expectRevert(BountyBoard.DeadlineNotPassed.selector);
    board.refund(id);

    vm.warp(block.timestamp + 1 days + 1);
    vm.prank(organizer);
    board.refund(id);
    assertEq(organizer.balance, 10 ether);
  }
}
