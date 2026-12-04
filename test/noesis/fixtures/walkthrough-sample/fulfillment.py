# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License.
import json
import sys


def shipping_label(order):
    """Accept a paid JSON record and prepare a local shipping label."""
    if order['status'] != 'paid':
        raise ValueError('Only paid orders can ship')
    return {'orderId': order['id'], 'label': 'PACK-' + order['id']}


if __name__ == '__main__':
    print(json.dumps(shipping_label(json.load(sys.stdin))))
