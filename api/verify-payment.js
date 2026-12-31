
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

    if (!secretKey) {
      return res.status(500).json({
        success: false,
        error: "Payment service is not configured."
      });
    }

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
        error: "Unable to verify payment."
      });
    }

    const payment = result.data;

    const expectedAmount = Number(
      payment.metadata?.total_kobo
    );

    if (
      payment.status !== "success" ||
      payment.currency !== "NGN" ||
      !Number.isSafeInteger(payment.amount) ||
      payment.amount <= 0 ||
      !Number.isSafeInteger(expectedAmount) ||
      expectedAmount !== payment.amount ||
      payment.reference !== reference
    ) {
      return res.status(400).json({
        success: false,
        error: "Payment verification failed. Amount or payment status did not match."
      });
    }

    return res.status(200).json({
      success: true,
      reference: payment.reference,
      amount: payment.amount,
      currency: payment.currency,
      email: payment.customer?.email,
      message: "Payment successfully verified."
    });

  } catch (error) {
    console.error("Payment verification error:", error);

    return res.status(500).json({
      success: false,
      error: "Payment verification failed. Please try again."
    });
  }
}
