
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed"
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

    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    const supabaseUrl =
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL;

    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!secretKey || !supabaseUrl || !serviceKey) {
      return res.status(500).json({
        success: false,
        error: "Payment verification service is not configured."
      });
    }

    // 1. Verify payment directly with Paystack
    const response = await fetch(
      "https://api.paystack.co/transaction/verify/" +
      encodeURIComponent(reference),
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json"
        }
      }
    );

    const result = await response.json();

    if (!response.ok || !result.status || !result.data) {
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
      payment.reference !== reference
    ) {
      return res.status(400).json({
        success: false,
        error: "Payment verification failed."
      });
    }

    // 2. Find the pending order in Supabase
    const orderUrl =
      `${supabaseUrl}/rest/v1/orders?` +
      new URLSearchParams({
        payment_reference: `eq.${reference}`,
        select: "id,customer_email,amount_kobo,total_amount_kobo,payment_status"
      }).toString();

    const orderResponse = await fetch(orderUrl, {
      method: "GET",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`
      }
    });

    if (!orderResponse.ok) {
      throw new Error("Could not retrieve the order from Supabase.");
    }

    const orders = await orderResponse.json();

    if (!Array.isArray(orders) || orders.length !== 1) {
      return res.status(404).json({
        success: false,
        error: "Matching order was not found."
      });
    }

    const order = orders[0];

    // 3. Compare payment against the amount stored in the order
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

    // Confirm the customer email also matches
    if (
      !order.customer_email ||
      order.customer_email.toLowerCase() !==
      String(payment.customer?.email || "").toLowerCase()
    ) {
      return res.status(400).json({
        success: false,
        error: "Payment customer details do not match the order."
      });
    }

    // 4. Avoid processing an already-paid order again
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

    // 5. Update the order to PAID in Supabase
    const updateUrl =
      `${supabaseUrl}/rest/v1/orders?` +
      new URLSearchParams({
        payment_reference: `eq.${reference}`,
        payment_status: "eq.pending",
        select: "id,payment_status"
      }).toString();

    const updateResponse = await fetch(updateUrl, {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        payment_status: "paid",
        updated_at: new Date().toISOString()
      })
    });

    if (!updateResponse.ok) {
      throw new Error("Could not update the order payment status.");
    }

    const updatedOrders = await updateResponse.json();

    if (!Array.isArray(updatedOrders) || updatedOrders.length !== 1) {
      return res.status(409).json({
        success: false,
        error: "Order status could not be confirmed. Please contact the pharmacy."
      });
    }

    // 6. Return successful confirmation
    return res.status(200).json({
      success: true,
      reference: payment.reference,
      amount: payment.amount,
      currency: payment.currency,
      email: payment.customer?.email,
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
