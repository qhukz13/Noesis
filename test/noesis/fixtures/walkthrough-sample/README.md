<!-- Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. -->
# Local order example

Open this directory as a workspace folder. This intentionally small sample uses
JavaScript to validate and price an order and Python to prepare a shipping label.
The handoff is a JSON record on standard input, not a direct cross-language call.
No dependencies or network are needed (Node and Python 3 are sufficient).

From this directory:

```sh
node --input-type=module -e "import { processOrder } from './order.mjs'; console.log(JSON.stringify(processOrder({id:'demo-1',items:[{quantity:2,unitCents:1250}]})));" | python3 fulfillment.py
```

Expected output: `{"orderId": "demo-1", "label": "PACK-demo-1"}`.

The intended boundary is local demonstration only. The `paid` status is assigned
without contacting a payment provider. There is no persistence, stock reservation,
authentication, or production-grade input validation. Pricing checks each item,
but does not guard the aggregate against integer overflow.
