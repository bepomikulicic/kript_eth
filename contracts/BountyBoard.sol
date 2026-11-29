// SPDX-License-Identifier: MIT
pragma solidity ^0.8.39;

/// @notice Holds bounty rewards. Vulnerability reports are never stored here.
contract BountyBoard {
  enum Status { Open, Awarded, Refunded }

  struct Bounty {
    address organizer;
    uint256 reward;
    uint64 deadline;
    Status status;
    string metadataURI;
  }

  uint256 public nextBountyId;
  mapping(uint256 => Bounty) public bounties;

  error InvalidReward();
  error InvalidDeadline();
  error InvalidRecipient();
  error BountyNotFound();
  error NotOrganizer();
  error BountyClosed();
  error DeadlinePassed();
  error DeadlineNotPassed();
  error TransferFailed();

  event BountyCreated(uint256 indexed id, address indexed organizer, uint256 reward, uint64 deadline, string metadataURI);
  event BountyAwarded(uint256 indexed id, address indexed recipient, uint256 reward);
  event BountyRefunded(uint256 indexed id, address indexed organizer, uint256 reward);

  function createBounty(string calldata metadataURI, uint64 deadline) external payable returns (uint256 id) {
    if (msg.value == 0) revert InvalidReward();
    if (deadline <= block.timestamp) revert InvalidDeadline();

    id = nextBountyId++;
    bounties[id] = Bounty(msg.sender, msg.value, deadline, Status.Open, metadataURI);
    emit BountyCreated(id, msg.sender, msg.value, deadline, metadataURI);
  }

  function award(uint256 id, address payable recipient) external {
    Bounty storage bounty = _openBounty(id);
    if (msg.sender != bounty.organizer) revert NotOrganizer();
    if (block.timestamp > bounty.deadline) revert DeadlinePassed();
    if (recipient == address(0) || recipient == address(this)) revert InvalidRecipient();

    bounty.status = Status.Awarded;
    uint256 reward = bounty.reward;
    (bool sent,) = recipient.call{value: reward}("");
    if (!sent) revert TransferFailed();
    emit BountyAwarded(id, recipient, reward);
  }

  function refund(uint256 id) external {
    Bounty storage bounty = _openBounty(id);
    if (msg.sender != bounty.organizer) revert NotOrganizer();
    if (block.timestamp <= bounty.deadline) revert DeadlineNotPassed();

    bounty.status = Status.Refunded;
    uint256 reward = bounty.reward;
    (bool sent,) = payable(bounty.organizer).call{value: reward}("");
    if (!sent) revert TransferFailed();
    emit BountyRefunded(id, bounty.organizer, reward);
  }

  function _openBounty(uint256 id) private view returns (Bounty storage bounty) {
    if (id >= nextBountyId) revert BountyNotFound();
    bounty = bounties[id];
    if (bounty.status != Status.Open) revert BountyClosed();
  }
}
