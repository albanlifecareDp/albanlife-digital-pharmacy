
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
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
        error: "Invalid payment reference."
      });
    }

    const secretKey = process.env.PAYSTACK_SECRET_KEY;

    if (!secretKey) {
      return res.status(500).json({
        error: "Payment service is not configured."
      });
    }

    const response = await fetch(
      "https://api.paystack.co/transaction/verify/" +
      encodeURIComponent(reference),
      {
        headers: {
          Authorization: `Bearer ${secretKey}`
        }
      }
    );

    const result = await response.json();

    if (!response.ok || !result.status) {
      return res.status(400).json({
        success: false,
        error: "Unable to verify payment."
      });
    }

    const payment = result.data;

    if (
      payment.status !== "success" ||
      payment.currency !== "NGN" ||
      !Number.isSafeInteger(payment.amount) ||
      payment.amount <= 0
    ) {
      return res.status(400).json({
        success: false,
        error: "Payment was not successful."
      });
    }

    return res.status(200).json({
      success: true,
      reference: payment.reference,
      amount: payment.amount,
      currency: payment.currency,
      message: "Payment successfully verified."
    });

  } catch (error) {
    console.error("Payment verification error:", error);

    return res.status(500).json({
      success: false,
      error: "Payment verification failed."
    });
  }
}
