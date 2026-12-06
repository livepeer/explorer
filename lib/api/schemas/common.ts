import { isAddress } from "viem";
import { z } from "zod";

/**
 * Shared primitives used by more than one API route.
 */

/**
 * Validates Ethereum addresses using viem.
 * Accepts valid lowercase/uppercase addresses and valid EIP-55 mixed-case addresses.
 */
export const AddressSchema = z.string().refine(isAddress, {
  message: "Invalid Ethereum address",
});

const MAX_UINT256 = 2n ** 256n - 1n;

/**
 * Numeric string that fits in a uint256, for values that are ABI-encoded.
 * Values that do not fit are rejected here so they get a 400 rather than
 * failing later during encoding.
 */
export const Uint256StringSchema = z
  .string()
  // Abort so BigInt() below only sees digits.
  .regex(/^\d+$/, { message: "Must be a numeric string", abort: true })
  .refine((value) => BigInt(value) <= MAX_UINT256, {
    message: "Must fit in a uint256",
  });
