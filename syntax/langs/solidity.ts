import { esc, codeLang } from "../dsl/index.ts";

export default codeLang({
  name: "solidity",
  aliases: ["sol"],
  group: "app",
  extensions: ["sol"],
  words: {
    keywords:
      "abstract anonymous as assembly break calldata catch constant constructor continue contract delete do else emit enum error event external fallback for function if immutable import indexed interface internal is library mapping memory modifier new override payable pragma private public pure receive return returns revert storage struct super this throw try type unchecked using view virtual while",
    types:
      "address bool byte bytes bytes1 bytes2 bytes4 bytes8 bytes16 bytes20 bytes32 int int8 int16 int32 int64 int128 int256 string uint uint8 uint16 uint32 uint64 uint128 uint256 fixed ufixed",
    constants: "true false wei gwei ether seconds minutes hours days weeks",
    typeAfter: "contract interface library struct enum error event is new",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    { quote: '"', escape: esc.backslash("hex2", "u4") },
    { quote: "'", escape: esc.backslash("hex2", "u4") },
  ],
});
