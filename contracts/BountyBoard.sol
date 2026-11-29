// SPDX-License-Identifier: MIT
pragma solidity ^0.8.39;

/// @notice Holds bounty rewards. Vulnerability reports are never stored here.
contract BountyBoard {
  enum Status { Open, Awarded, Refunded, Stopped }

  struct Bounty {
    address organizer;
    uint256 reward;
    uint64 deadline;
    Status status;
    string metadataURI;
  }

  uint256 public nextBountyId;
  mapping(uint256 => Bounty) public bounties;
  mapping(uint256 => uint256) public escrowedFees;
  uint256 public constant FEE_BPS = 500;
  address payable public immutable feeRecipient;

  error InvalidReward();
  error InvalidFunding();
  error InvalidFeeRecipient();
  error InvalidDeadline();
  error InvalidRecipient();
  error BountyNotFound();
  error NotOrganizer();
  error BountyClosed();
  error DeadlinePassed();
  error DeadlineNotPassed();
  error TransferFailed();

  event BountyCreated(uint256 indexed id, address indexed organizer, uint256 reward, uint64 deadline, string metadataURI);
  event BountyStopped(uint256 indexed id, address indexed organizer);
  event BountyAwarded(uint256 indexed id, address indexed recipient, uint256 reward);
  event BountyRefunded(uint256 indexed id, address indexed organizer, uint256 reward);
  event PlatformFeePaid(uint256 indexed id, address indexed recipient, uint256 fee);

  constructor(address payable recipient) {
    if (recipient == address(0)) revert InvalidFeeRecipient();
    feeRecipient = recipient;
  }

  function platformFee(uint256 reward) public pure returns (uint256) {
    return reward * FEE_BPS / 10_000;
  }

  function createBounty(string calldata metadataURI, uint64 deadline, uint256 reward) external payable returns (uint256 id) {
    if (reward == 0) revert InvalidReward();
    if (deadline <= block.timestamp) revert InvalidDeadline();
    uint256 fee = platformFee(reward);
    if (msg.value != reward + fee) revert InvalidFunding();

    id = nextBountyId++;
    bounties[id] = Bounty(msg.sender, reward, deadline, Status.Open, metadataURI);
    escrowedFees[id] = fee;
    emit BountyCreated(id, msg.sender, reward, deadline, metadataURI);
  }

  function award(uint256 id, address payable recipient) external {
    Bounty storage bounty = _unsettledBounty(id);
    if (msg.sender != bounty.organizer) revert NotOrganizer();
    if (block.timestamp > bounty.deadline) revert DeadlinePassed();
    if (recipient == address(0) || recipient == address(this) || recipient == bounty.organizer) revert InvalidRecipient();

    bounty.status = Status.Awarded;
    uint256 reward = bounty.reward;
    uint256 fee = escrowedFees[id];
    delete escrowedFees[id];
    (bool sent,) = recipient.call{value: reward}("");
    if (!sent) revert TransferFailed();
    (sent,) = feeRecipient.call{value: fee}("");
    if (!sent) revert TransferFailed();
    emit BountyAwarded(id, recipient, reward);
    emit PlatformFeePaid(id, feeRecipient, fee);
  }

  function refund(uint256 id) external {
    Bounty storage bounty = _unsettledBounty(id);
    if (msg.sender != bounty.organizer) revert NotOrganizer();
    if (block.timestamp <= bounty.deadline) revert DeadlineNotPassed();

    bounty.status = Status.Refunded;
    uint256 reward = bounty.reward;
    uint256 fee = escrowedFees[id];
    delete escrowedFees[id];
    (bool sent,) = payable(bounty.organizer).call{value: reward + fee}("");
    if (!sent) revert TransferFailed();
    emit BountyRefunded(id, bounty.organizer, reward);
  }

  /// @notice Stops new reports while keeping the reward available for existing reports.
  function stop(uint256 id) external {
    Bounty storage bounty = _unsettledBounty(id);
    if (msg.sender != bounty.organizer) revert NotOrganizer();
    if (bounty.status != Status.Open) revert BountyClosed();
    if (block.timestamp > bounty.deadline) revert DeadlinePassed();

    bounty.status = Status.Stopped;
    emit BountyStopped(id, msg.sender);
  }

  function _unsettledBounty(uint256 id) private view returns (Bounty storage bounty) {
    if (id >= nextBountyId) revert BountyNotFound();
    bounty = bounties[id];
    if (bounty.status != Status.Open && bounty.status != Status.Stopped) revert BountyClosed();
  }
}
