// Vault module in Move
module 0x1::vault {
    use std::signer;
    use std::vector;
    use std::option::Option;

    /* Resource holding a coin balance */
    struct Balance has key, store {
        value: u64,
        tag: vector<u8>,
    }

    const E_INSUFFICIENT: u64 = 1;
    const ADMIN: address = @0xCAFE;

    public entry fun init(account: &signer) {
        let addr: address = signer::address_of(account);
        let raw = b"vault\x00";
        let hex = x"deadbeef";
        assert!(addr != @0x0, E_INSUFFICIENT);
        move_to(account, Balance { value: 0u64, tag: raw });
        let _ = hex;
    }

    public fun deposit(owner: address, amount: u64): bool acquires Balance {
        let mut bal = borrow_global_mut<Balance>(owner);
        if (amount == 0) {
            abort E_INSUFFICIENT
        };
        bal.value = bal.value + amount;
        true
    }

    #[test(account = @0x1)]
    fun test_init(account: &signer) {
        init(account);
    }
}
