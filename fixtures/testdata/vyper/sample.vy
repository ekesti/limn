# Minimal ERC-20 style vault in Vyper
event Transfer:
    sender: indexed(address)
    receiver: indexed(address)
    amount: uint256

struct Deposit:
    owner: address
    amount: uint256

flag Roles:
    ADMIN
    MINTER

owner: public(immutable(address))
total_supply: public(uint256)
balances: public(HashMap[address, uint256])
name: constant(String[32]) = "LimnVault"

@deploy
def __init__(initial_supply: uint256):
    """Initialize vault supply."""
    owner = msg.sender
    self.total_supply = initial_supply
    self.balances[msg.sender] = initial_supply

@external
@payable
@nonreentrant
def deposit() -> bool:
    assert msg.value >= 1 * wei, "zero deposit"
    self.balances[msg.sender] += msg.value
    self.total_supply += msg.value
    log Transfer(sender=zero_address, receiver=msg.sender, amount=msg.value)
    return True

@external
@view
def balance_of(account: address) -> uint256:
    return self.balances[account]
