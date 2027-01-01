
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  try {
    const {
      email,
      cart,
      customerName,
      customerPhone,
      deliveryAddress,
      prescription_request_id
    } = req.body || {};

    // 1. VALIDATE CUSTOMER DETAILS

    if (
      typeof email !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      typeof customerName !== "string" ||
      !customerName.trim() ||
      typeof customerPhone !== "string" ||
      !customerPhone.trim() ||
      typeof deliveryAddress !== "string" ||
      !deliveryAddress.trim() ||
      !Array.isArray(cart) ||
      cart.length === 0 ||
      cart.length > 50
    ) {
      return res.status(400).json({
        success: false,
        error: "Valid customer details and shopping cart are required."
      });
    }

    // 2. ENVIRONMENT VARIABLES

    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    const publicKey = process.env.PAYSTACK_PUBLIC_KEY;

    const supabaseUrl = (
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      ""
    ).replace(/\/+$/, "");

    const supabaseKey =
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    const serviceKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (
      !secretKey ||
      !publicKey ||
      !supabaseUrl ||
      !supabaseKey ||
      !serviceKey
    ) {
      return res.status(500).json({
        success: false,
        error: "Payment service is not configured."
      });
    }

    const customerEmail = email.trim().toLowerCase();

    // 3. VERIFY PRODUCTS FROM SUPABASE

    const productResponse = await fetch(
      `${supabaseUrl}/rest/v1/products?select=*&limit=1000`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`
        }
      }
    );

    if (!productResponse.ok) {
      throw new Error(
        "Could not verify product catalogue."
      );
    }

    const products = await productResponse.json();

    if (!Array.isArray(products)) {
      throw new Error(
        "Invalid product catalogue response."
      );
    }

    let totalNaira = 0;

    const verifiedItems = [];
    const prescriptionCartItems = [];

    for (const item of cart) {
      const quantity = Number(item.quantity);

      if (
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 100
      ) {
        return res.status(400).json({
          success: false,
          error: "Invalid product quantity."
        });
      }

      const product = products.find(p => {
        if (item.item_no != null && item.item_no !== "") {
          return (
            String(p.item_no) === String(item.item_no)
          );
        }

        return (
          p.product_name === item.product_name
        );
      });

      if (!product) {
        return res.status(400).json({
          success: false,
          error: "A selected product could not be verified."
        });
      }

      const price = Number(
        product.selling_price_ngn ??
        product.suggested_price_ngn ??
        0
      );

      if (!Number.isFinite(price) || price <= 0) {
        return res.status(400).json({
          success: false,
          error: "A product has an invalid price."
        });
      }

      if (
        product.stock_quantity !== null &&
        product.stock_quantity !== undefined &&
        product.stock_quantity !== "" &&
        Number(product.stock_quantity) < quantity
      ) {
        return res.status(400).json({
          success: false,
          error:
            `Insufficient stock for ${product.product_name}.`
        });
      }

      const prescriptionValue = String(
        product.prescription_required ?? ""
      ).trim().toLowerCase();

      const requiresPrescription = [
        "yes",
        "true",
        "1",
        "required"
      ].includes(prescriptionValue);

      totalNaira += price * quantity;

      verifiedItems.push({
        product_id: product.id,
        product_name: product.product_name,
        item_no: product.item_no ?? null,
        quantity,
        unit_price: price
      });

      if (requiresPrescription) {
        prescriptionCartItems.push({
          product_id: String(product.id),
          quantity
        });
      }
    }

    // 4. VERIFY PHARMACIST APPROVAL
    // This check is performed on the server.
    // Customer-side approval alone is not trusted.

    if (prescriptionCartItems.length > 0) {

      const validRequestId =
        typeof prescription_request_id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
          .test(prescription_request_id);

      if (!validRequestId) {
        return res.status(403).json({
          success: false,
          error:
            "A valid prescription reference is required before payment."
        });
      }

      const requestUrl =
        `${supabaseUrl}/rest/v1/prescription_requests` +
        `?id=eq.${encodeURIComponent(prescription_request_id)}` +
        `&customer_email=eq.${encodeURIComponent(customerEmail)}` +
        `&select=id,status,customer_email`;

      const requestResponse = await fetch(
        requestUrl,
        {
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`
          }
        }
      );

      if (!requestResponse.ok) {
        throw new Error(
          "Unable to verify prescription approval."
        );
      }

      const requests = await requestResponse.json();

      if (
        !Array.isArray(requests) ||
        requests.length !== 1
      ) {
        return res.status(403).json({
          success: false,
          error:
            "Prescription request could not be verified for this customer."
        });
      }

      const prescriptionRequest = requests[0];

      if (prescriptionRequest.status !== "approved") {
        return res.status(403).json({
          success: false,
          error:
            "Payment is blocked. Your prescription must be approved by our pharmacist first."
        });
      }

      // Retrieve the products and quantities
      // recorded against this approved prescription.

      const itemsUrl =
        `${supabaseUrl}/rest/v1/prescription_request_items` +
        `?prescription_request_id=eq.${encodeURIComponent(prescription_request_id)}` +
        `&select=product_id,quantity`;

      const itemsResponse = await fetch(
        itemsUrl,
        {
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`
          }
        }
      );

      if (!itemsResponse.ok) {
        throw new Error(
          "Unable to verify approved prescription items."
        );
      }

      const approvedItems = await itemsResponse.json();

      if (
        !Array.isArray(approvedItems) ||
        approvedItems.length === 0
      ) {
        return res.status(403).json({
          success: false,
          error:
            "No approved prescription products were found."
        });
      }

      // Compare the exact product IDs and quantities.

      const approvedMap = new Map();

      for (const item of approvedItems) {
        const id = String(item.product_id);
        const quantity = Number(item.quantity);

        if (
          !Number.isInteger(quantity) ||
          quantity < 1
        ) {
          throw new Error(
            "Invalid approved prescription quantity."
          );
        }

        approvedMap.set(
          id,
          (approvedMap.get(id) || 0) + quantity
        );
      }

      const cartMap = new Map();

      for (const item of prescriptionCartItems) {
        cartMap.set(
          item.product_id,
          (cartMap.get(item.product_id) || 0) +
          item.quantity
        );
      }

      if (approvedMap.size !== cartMap.size) {
        return res.status(403).json({
          success: false,
          error:
            "Your cart does not match the pharmacist-approved prescription."
        });
      }

      for (const [productId, quantity] of cartMap) {
        if (approvedMap.get(productId) !== quantity) {
          return res.status(403).json({
            success: false,
            error:
              "The prescription products or quantities have changed. Please submit the correct prescription for review."
          });
        }
      }
    }

    // 5. CALCULATE VERIFIED PAYMENT

    const amountKobo = Math.round(totalNaira * 100);

    if (
      !Number.isSafeInteger(amountKobo) ||
      amountKobo <= 0
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid payment amount."
      });
    }

    // 6. INITIALIZE PAYSTACK PAYMENT

    const paymentResponse = await fetch(
      "https://api.paystack.co/transaction/initialize",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: customerEmail,
          amount: amountKobo,
          currency: "NGN",
          metadata: {
            pharmacy: "AlbanLife Care Digital Pharmacy",
            total_kobo: amountKobo,
            prescription_request_id:
              prescriptionCartItems.length > 0
                ? prescription_request_id
                : null,
            items: verifiedItems
          }
        })
      }
    );

    const paymentResult =
      await paymentResponse.json();

    if (
      !paymentResponse.ok ||
      !paymentResult.status ||
      !paymentResult.data?.access_code
    ) {
      return res.status(502).json({
        success: false,
        error:
          "Unable to initialize payment. Please try again."
      });
    }

    const reference = paymentResult.data.reference;

    // 7. SAVE PENDING ORDER TO SUPABASE

    const order = {
      customer_name: customerName.trim(),
      customer_email: customerEmail,
      customer_phone: customerPhone.trim(),
      delivery_address: deliveryAddress.trim(),
      items: verifiedItems,
      amount_kobo: amountKobo,
      total_amount_kobo: amountKobo,
      currency: "NGN",
      payment_reference: reference,
      payment_status: "pending"
    };

    const orderResponse = await fetch(
      `${supabaseUrl}/rest/v1/orders`,
      {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal"
        },
        body: JSON.stringify(order)
      }
    );

    if (!orderResponse.ok) {
      console.error(
        "Supabase order save failed:",
        orderResponse.status
      );

      return res.status(500).json({
        success: false,
        error:
          "Unable to save your order. Please contact support before attempting another payment."
      });
    }

    // 8. RETURN PAYMENT ACCESS CODE

    return res.status(200).json({
      success: true,
      public_key: publicKey,
      access_code: paymentResult.data.access_code,
      reference
    });

  } catch (error) {
    console.error(
      "Payment initialization error:",
      error
    );

    return res.status(500).json({
      success: false,
      error:
        "Payment initialization failed. Please try again."
    });
  }
}
