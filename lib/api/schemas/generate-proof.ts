import { z } from "zod";

import { AddressSchema, Uint256StringSchema } from "./common";

export const GenerateProofInputSchema = z.object({
  account: AddressSchema,
  delegate: AddressSchema,
  stake: Uint256StringSchema,
  fees: Uint256StringSchema,
});
