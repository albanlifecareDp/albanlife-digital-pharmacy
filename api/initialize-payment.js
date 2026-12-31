
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  try {
    const {
      email,
      cart
    } = req.body || {};

    if (
      !email ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !Array.isArray(cart) ||
      cart.length === 0 ||
      cart.length > 50
    ) {
      return res.status(400).json({
        error: "Valid email and shopping cart are required."
      });
    }

    const paystackSecret =
      process.env.PAYSTACK_SECRET_KEY;

    const supabaseUrl =
      process.env.SUPABASE_URL;

    const supabaseKey =
      process.env.SUPABASE_PUBLISHABLE_KEY;

    if (!paystackSecret || !supabaseUrl || !supabaseKey) {
      return res.status(500).json({
        error: "Payment service is not configured."
      });
    }

    // Retrieve trusted product prices from Supabase.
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
      throw new Error("Could not verify product catalogue.");
    }

    const products = await productResponse.json();

    let totalNaira = 0;
    const verifiedItems = [];

    for (const item of cart) {
      const quantity = Number(item.quantity);

      if (
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 100
      ) {
        return res.status(400).json({
          error: "Invalid product quantity."
        });
      }

      const product = products.find(p => {
        if (item.item_no != null && item.item_no !== "") {
          return String(p.item_no) === String(item.item_no);
        }

        return p.product_name === item.product_name;
      });

      if (!product) {
        return res.status(400).json({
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
          error: `Insufficient stock for ${product.product_name}.`
        });
      }

      totalNaira += price * quantity;

      verifiedItems.push({
        product_name: product.product_name,
        item_no: product.item_no ?? null,
        quantity,
        unit_price: price
      });
    }

    const amountKobo = Math.round(totalNaira * 100);

    if (
      !Number.isSafeInteger(amountKobo) ||
      amountKobo <= 0
    ) {
      return res.status(400).json({
        error: "Invalid payment amount."
      });
    }

    // Initialize transaction securely with Paystack.
    const paymentResponse = await fetch(
      "https://api.paystack.co/transaction/initialize",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${paystackSecret}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email,
          amount: amountKobo,
          currency: "NGN",
          metadata: {
            pharmacy: "AlbanLife Care Digital Pharmacy",
            items: verifiedItems
          }
        })
      }
    );

    const paymentResult = await paymentResponse.json();

    if (!paymentResponse.ok || !paymentResult.status) {
      console.error("Paystack initialization failed.");
      return res.status(502).json({
        error: "Unable to initialize payment. Please try again."
      });
    }

    return res.status(200).json({
      access_code: paymentResult.data.access_code,
      reference: paymentResult.data.reference
    });

  } catch (error) {
    console.error("Payment initialization error:", error);

    return res.status(500).json({
      error: "Payment initialization failed. Please try again."
    });
  }
}
