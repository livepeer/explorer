import { Uint256StringSchema } from "./common";

/**
 * Validates a proposal ID: a numeric string that fits in a uint256, since it is
 * ABI-encoded for the governor contract calls.
 */
export const ProposalIdSchema = Uint256StringSchema;
