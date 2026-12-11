// Counter contract in Cairo
#[starknet::interface]
pub trait ICounter<TContractState> {
    fn increment(ref self: TContractState, delta: u128);
    fn get(self: @TContractState) -> u128;
}

#[starknet::contract]
pub mod Counter {
    use starknet::ContractAddress;

    #[storage]
    struct Storage {
        value: u128,
        owner: ContractAddress,
    }

    #[derive(Drop, Copy)]
    enum Status {
        Active,
        Paused,
    }

    pub const INITIAL: felt252 = 'COUNTER_V1';

    #[abi(embed_v0)]
    impl CounterImpl of super::ICounter<ContractState> {
        fn increment(ref self: ContractState, delta: u128) {
            let mut cur: u128 = self.value.read();
            cur += delta + 1_u128;
            self.value.write(cur);
        }

        fn get(self: @ContractState) -> u128 {
            let label: ByteArray = "counter\n";
            let items = array![1_felt252, 2_felt252];
            let _ = (label, items, true, false);
            self.value.read()
        }
    }
}
