import 'event.dart';
import 'zone.dart';

/// Payment methods offered at the kiosk.
enum PaymentMethod { qpay, card }

/// Ice rink: the hours a skater can buy at once (the backend checks the same).
const int rinkMinHours = 1;
const int rinkMaxHours = 8;

/// The hours picked when the pop-up opens.
const int rinkDefaultHours = 2;

/// Ice rink: what [hours] cost. A size's price is for the rink's set time
/// (admin "Гулгах хугацаа", e.g. 120 minutes): 10,000₮ for 120 minutes makes
/// 2 hours 10,000₮ and 3 hours 15,000₮. Same rule as the backend.
int rinkHoursPrice(int price, int hours, int? setMinutes) {
  final minutes = (setMinutes ?? 0) > 0 ? setMinutes! : 60;
  return (price * hours * 60 / minutes).round();
}

/// Ice rink: the sled + skating package, one price for any size. Neither half
/// starts at purchase: the sled's when it is handed out, the skating's when the
/// ticket is scanned at the rink. Sent by the backend; null when not on sale.
class RinkPackage {
  final int price;
  final int sledHours;
  final int skateHours;
  const RinkPackage({required this.price, required this.sledHours, required this.skateHours});

  static RinkPackage? fromJson(Object? j) {
    if (j is! Map<String, dynamic>) return null;
    int n(String key) => (j[key] as num?)?.toInt() ?? 0;
    final p = RinkPackage(price: n('price'), sledHours: n('sled_hours'), skateHours: n('skate_hours'));
    return p.price > 0 && p.sledHours > 0 && p.skateHours > 0 ? p : null;
  }
}

/// One line of an order: a zone (a skate size at the rink), how many, and at
/// the rink the hours bought, for which the size's price is per hour.
class OrderItem {
  final Zone zone;
  final int qty;

  /// Rink only. Null: an event ticket, priced at the zone's price.
  final int? hours;

  /// Rink: the time the size's price is for (the rink's set time).
  final int? setMinutes;

  /// Rink: these tickets are the sled + skating package, at its own price.
  final RinkPackage? package;

  const OrderItem({required this.zone, required this.qty, this.hours, this.setMinutes, this.package});

  int get unitPrice => package != null
      ? package!.price
      : hours == null
          ? zone.price
          : rinkHoursPrice(zone.price, hours!, setMinutes);

  /// Would [o] sit on the same cart line (same size, hours and kind)?
  bool sameLine(OrderItem o) =>
      zone.id == o.zone.id && hours == o.hours && (package == null) == (o.package == null);

  OrderItem plus(int more) =>
      OrderItem(zone: zone, qty: qty + more, hours: hours, setMinutes: setMinutes, package: package);

  int get total => unitPrice * qty;
}

/// A draft order assembled as the customer moves through the flow:
/// event -> zone + quantity (rink: a cart of sizes and hours) -> payment ->
/// confirmation.
///
/// Money is computed here only for display. The backend is authoritative for
/// totals, capacity holds and the fiscal receipt.
class TicketOrder {
  final Event event;

  /// The first line's zone (an event order has just the one).
  final Zone zone;

  /// Tickets in the whole order.
  final int quantity;
  final PaymentMethod? method;

  /// Order reference, assigned by the backend on success. Mocked here.
  final String? reference;

  /// Rink only: the buyer's 8-digit mobile, for the LED board and the SMS.
  final String? buyerPhone;

  final List<OrderItem>? _cart;

  const TicketOrder({
    required this.event,
    required this.zone,
    required this.quantity,
    this.method,
    this.reference,
    this.buyerPhone,
  }) : _cart = null;

  /// Rink: several sizes, each with its own hours.
  TicketOrder.cart({
    required this.event,
    required List<OrderItem> items,
    this.method,
    this.reference,
    this.buyerPhone,
  })  : assert(items.isNotEmpty),
        _cart = List.unmodifiable(items),
        zone = items.first.zone,
        quantity = items.fold(0, (n, i) => n + i.qty);

  List<OrderItem> get items => _cart ?? [OrderItem(zone: zone, qty: quantity)];

  int get total => items.fold(0, (s, i) => s + i.total);

  TicketOrder copyWith({
    int? quantity,
    PaymentMethod? method,
    String? reference,
    String? buyerPhone,
  }) {
    final cart = _cart;
    if (cart != null) {
      return TicketOrder.cart(
        event: event,
        items: cart,
        method: method ?? this.method,
        reference: reference ?? this.reference,
        buyerPhone: buyerPhone ?? this.buyerPhone,
      );
    }
    return TicketOrder(
      event: event,
      zone: zone,
      quantity: quantity ?? this.quantity,
      method: method ?? this.method,
      reference: reference ?? this.reference,
      buyerPhone: buyerPhone ?? this.buyerPhone,
    );
  }
}
