
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  try {
    const { reference } = req.body || {};

    if (
      typeof reference !== "string" ||
      !reference.trim() ||
      reference.length > 100
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid payment reference."
      });
    }

    const cleanReference = reference.trim();

    const secretKey = process.env.PAYSTACK_SECRET_KEY;

    const supabaseUrl = (
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      ""
    ).replace(/\/+$/, "");

    const serviceKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!secretKey || !supabaseUrl || !serviceKey) {
      return res.status(500).json({
        success: false,
        error: "Payment verification service is not configured."
      });
    }

    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`
    };

    // 1. VERIFY TRANSACTION DIRECTLY WITH PAYSTACK

    const response = await fetch(
      "https://api.paystack.co/transaction/verify/" +
      encodeURIComponent(cleanReference),
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json"
        }
      }
    );

    const result = await response.json();

    if (
      !response.ok ||
      !result.status ||
      !result.data
    ) {
      return res.status(400).json({
        success: false,
        error: "Unable to verify payment with Paystack."
      });
    }

    const payment = result.data;

    if (
      payment.status !== "success" ||
      payment.currency !== "NGN" ||
      !Number.isSafeInteger(payment.amount) ||
      payment.amount <= 0 ||
      payment.reference !== cleanReference
    ) {
      return res.status(400).json({
        success: false,
        error: "Payment verification failed."
      });
    }

    // 2. FIND THE MATCHING PENDING ORDER

    const orderUrl =
      `${supabaseUrl}/rest/v1/orders?` +
      new URLSearchParams({
        payment_reference: `eq.${cleanReference}`,
        select: "id,customer_email,amount_kobo,total_amount_kobo,payment_status,items"
      }).toString();

    const orderResponse = await fetch(orderUrl, {
      headers
    });

    if (!orderResponse.ok) {
      throw new Error("Could not retrieve the order.");
    }

    const orders = await orderResponse.json();

    if (!Array.isArray(orders) || orders.length !== 1) {
      return res.status(404).json({
        success: false,
        error: "Matching order was not found."
      });
    }

    const order = orders[0];

    // 3. CHECK PAYMENT AMOUNT

    const expectedAmount = Number(
      order.amount_kobo ?? order.total_amount_kobo
    );

    if (
      !Number.isSafeInteger(expectedAmount) ||
      expectedAmount <= 0 ||
      payment.amount !== expectedAmount
    ) {
      return res.status(400).json({
        success: false,
        error: "Payment amount does not match the order."
      });
    }

    // 4. CHECK CUSTOMER EMAIL

    const orderEmail =
      String(order.customer_email || "").trim().toLowerCase();

    const paymentEmail =
      String(payment.customer?.email || "").trim().toLowerCase();

    if (!orderEmail || orderEmail !== paymentEmail) {
      return res.status(400).json({
        success: false,
        error: "Payment customer details do not match the order."
      });
    }

    // 5. DO NOT PROCESS AN ALREADY PAID ORDER AGAIN

    if (order.payment_status === "paid") {
      return res.status(200).json({
        success: true,
        reference: payment.reference,
        amount: payment.amount,
        currency: payment.currency,
        message: "Payment was already verified."
      });
    }

    if (order.payment_status !== "pending") {
      return res.status(400).json({
        success: false,
        error: "This order is not awaiting payment."
      });
    }

    // 6. RECHECK PRESCRIPTION REQUIREMENTS
    // The prescription reference was placed in Paystack
    // metadata by initialize-payment.js.

    if (!Array.isArray(order.items) || order.items.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Order items could not be verified."
      });
    }

    const metadata =
      payment.metadata &&
      typeof payment.metadata === "object"
        ? payment.metadata
        : {};

    const prescriptionRequestId =
      metadata.prescription_request_id;

    // Retrieve the current product catalogue to identify
    // prescription-required products in this order.

    const productResponse = await fetch(
      `${supabaseUrl}/rest/v1/products?select=id,prescription_required&limit=1000`,
      {
        headers
      }
    );

    if (!productResponse.ok) {
      throw new Error("Could not verify order products.");
    }

    const catalogue = await productResponse.json();

    if (!Array.isArray(catalogue)) {
      throw new Error("Invalid product catalogue response.");
    }

    const prescriptionItems = [];

    for (const item of order.items) {
      const product = catalogue.find(
        p => String(p.id) === String(item.product_id)
      );

      if (!product) {
        return res.status(400).json({
          success: false,
          error: "An order product could not be verified."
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

      if (requiresPrescription) {
        const quantity = Number(item.quantity);

        if (
          !Number.isInteger(quantity) ||
          quantity < 1
        ) {
          return res.status(400).json({
            success: false,
            error: "Invalid prescription product quantity."
          });
        }

        prescriptionItems.push({
          product_id: String(item.product_id),
          quantity
        });
      }
    }

    // If the order contains prescription medicines,
    // independently verify pharmacist approval again.

    if (prescriptionItems.length > 0) {

      const validRequestId =
        typeof prescriptionRequestId === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
          .test(prescriptionRequestId);

      if (!validRequestId) {
        return res.status(403).json({
          success: false,
          error: "Prescription approval reference is missing."
        });
      }

      const requestUrl =
        `${supabaseUrl}/rest/v1/prescription_requests` +
        `?id=eq.${encodeURIComponent(prescriptionRequestId)}` +
        `&customer_email=eq.${encodeURIComponent(orderEmail)}` +
        `&select=id,status,customer_email`;

      const requestResponse = await fetch(requestUrl, {
        headers
      });

      if (!requestResponse.ok) {
        throw new Error("Could not verify prescription approval.");
      }

      const requests = await requestResponse.json();

      if (
        !Array.isArray(requests) ||
        requests.length !== 1 ||
        requests[0].status !== "approved"
      ) {
        return res.status(403).json({
          success: false,
          error: "Payment cannot be confirmed because pharmacist approval could not be verified."
        });
      }

      // Retrieve the products attached to the approved request.

      const itemsUrl =
        `${supabaseUrl}/rest/v1/prescription_request_items` +
        `?prescription_request_id=eq.${encodeURIComponent(prescriptionRequestId)}` +
        `&select=product_id,quantity`;

      const approvedResponse = await fetch(itemsUrl, {
        headers
      });

      if (!approvedResponse.ok) {
        throw new Error("Could not verify approved prescription items.");
      }

      const approvedItems = await approvedResponse.json();

      if (
        !Array.isArray(approvedItems) ||
        approvedItems.length === 0
      ) {
        return res.status(403).json({
          success: false,
          error: "Approved prescription products were not found."
        });
      }

      const approvedMap = new Map();

      for (const item of approvedItems) {
        const id = String(item.product_id);
        const quantity = Number(item.quantity);

        if (
          !Number.isInteger(quantity) ||
          quantity < 1
        ) {
          return res.status(403).json({
            success: false,
            error: "Invalid approved prescription quantity."
          });
        }

        approvedMap.set(
          id,
          (approvedMap.get(id) || 0) + quantity
        );
      }

      const cartMap = new Map();

      for (const item of prescriptionItems) {
        cartMap.set(
          item.product_id,
          (cartMap.get(item.product_id) || 0) +
          item.quantity
        );
      }

      if (approvedMap.size !== cartMap.size) {
        return res.status(403).json({
          success: false,
          error: "Order does not match the pharmacist-approved prescription."
        });
      }

      for (const [productId, quantity] of cartMap) {
        if (approvedMap.get(productId) !== quantity) {
          return res.status(403).json({
            success: false,
            error: "Prescription products or quantities do not match the approved request."
          });
        }
      }

    } else if (prescriptionRequestId) {
      return res.status(400).json({
        success: false,
        error: "Unexpected prescription reference for this order."
      });
    }

    // 7. MARK ORDER AS PAID ONLY AFTER ALL CHECKS

    const updateUrl =
      `${supabaseUrl}/rest/v1/orders?` +
      new URLSearchParams({
        payment_reference: `eq.${cleanReference}`,
        payment_status: "eq.pending",
        select: "id,payment_status"
      }).toString();

    const updateResponse = await fetch(updateUrl, {
      method: "PATCH",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        payment_status: "paid",
        updated_at: new Date().toISOString()
      })
    });

    if (!updateResponse.ok) {
      throw new Error("Could not update order payment status.");
    }

    const updatedOrders = await updateResponse.json();

    if (
      !Array.isArray(updatedOrders) ||
      updatedOrders.length !== 1
    ) {
      return res.status(409).json({
        success: false,
        error: "Order payment status could not be confirmed. Please contact the pharmacy."
      });
    }

    // 8. RETURN CONFIRMATION

    return res.status(200).json({
      success: true,
      reference: payment.reference,
      amount: payment.amount,
      currency: payment.currency,
      email: paymentEmail,
      message: "Payment successfully verified and order saved."
    });

  } catch (error) {
    console.error("Payment verification error:", error);

    return res.status(500).json({
      success: false,
      error: "Payment verification failed. Please try again."
    });
  }
}
