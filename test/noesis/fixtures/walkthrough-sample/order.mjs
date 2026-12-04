// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.
import { priceOrder } from './pricing.mjs';

/** Validate an order and build the JSON record consumed by fulfillment.py. */
export function processOrder(order) {
	if (!order.id || order.items.length === 0) {
		throw new Error('An order needs an id and at least one item');
	}
	const totalCents = priceOrder(order.items);
	const message = 'Merci 🛒 — commande reçue';
	return { id: order.id, totalCents, message, status: 'paid' };
}
