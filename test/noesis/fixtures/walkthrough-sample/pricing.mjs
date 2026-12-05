// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.

/** Sum positive integer quantities at nonnegative integer prices in cents. */
export function priceOrder(items) {
	return items.reduce((total, item) => {
		if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0 ||
			!Number.isSafeInteger(item.unitCents) || item.unitCents < 0) {
			throw new Error('Invalid quantity or price');
		}
		return total + item.quantity * item.unitCents;
	}, 0);
}
