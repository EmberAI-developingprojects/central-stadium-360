import 'package:flutter/material.dart';
import '../l10n/app_lang.dart';
import '../l10n/strings.dart';
import '../models/event.dart';
import '../models/ticket_order.dart';
import '../models/zone.dart';
import '../theme/app_colors.dart';
import '../theme/app_theme.dart';
import '../theme/decorations.dart';
import '../theme/formatting.dart';
import '../widgets/event_banner.dart';
import '../widgets/kiosk_scaffold.dart';
import '../widgets/quantity_selector.dart';
import '../widgets/zone_tile.dart';
import 'payment_screen.dart';
import 'rink_phone_screen.dart';

/// Event detail (portrait): scrollable hero + zone picker, with the
/// quantity/total/continue bar pinned at the bottom.
class EventDetailScreen extends StatefulWidget {
  final Event event;
  const EventDetailScreen({super.key, required this.event});

  @override
  State<EventDetailScreen> createState() => _EventDetailScreenState();
}

class _EventDetailScreenState extends State<EventDetailScreen> {
  Zone? _selected;
  int _qty = 1;

  /// Rink: tickets put in the cart (size, how many, hours), paid together.
  final List<OrderItem> _cart = [];

  /// Rink: the buyer is picking the sled + skating package, not plain hours.
  bool _wantPackage = false;
  RinkPackage? get _package => _wantPackage ? widget.event.rinkPackage : null;

  bool get _isRink => widget.event.isRink;
  int? get _setMinutes => widget.event.rinkDurationMinutes;
  int get _cartTotal => _cart.fold(0, (s, i) => s + i.total);
  int get _cartCount => _cart.fold(0, (n, i) => n + i.qty);
  int _inCart(Zone z) => _cart.where((i) => i.zone.id == z.id).fold(0, (n, i) => n + i.qty);
  int _left(Zone z) => z.available - _inCart(z);

  int get _total => _isRink ? _cartTotal : (_selected?.price ?? 0) * _qty;
  int get _maxQty {
    final sel = _selected;
    final avail = sel == null ? 0 : _left(sel);
    return avail < 8 ? avail : 8;
  }

  void _continue() {
    if (_isRink) {
      // A size picked: ask for the hours first. Otherwise pay for the cart.
      if (_selected != null) {
        _askHours();
      } else if (_cart.isNotEmpty) {
        _toPayment();
      }
      return;
    }
    final order = TicketOrder(event: widget.event, zone: _selected!, quantity: _qty);
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => PaymentScreen(order: order)));
  }

  /// Rink: the hours pop-up (for a package, how it works). "Сагслах" keeps the buyer here to add another
  /// size or time; "Төлбөр рүү шилжих" goes on with the whole cart.
  Future<void> _askHours() async {
    final zone = _selected!;
    final qty = _qty;
    final package = _package;
    final res = await showDialog<({int hours, bool pay})>(
      context: context,
      builder: (_) => _HoursDialog(
        zone: zone,
        setMinutes: _setMinutes,
        package: package,
        qty: qty,
        cartCount: _cartCount,
        cartTotal: _cartTotal,
      ),
    );
    if (res == null || !mounted) return;
    setState(() {
      final item = OrderItem(zone: zone, qty: qty, hours: res.hours, setMinutes: _setMinutes, package: package);
      final at = _cart.indexWhere(item.sameLine);
      if (at >= 0) {
        _cart[at] = _cart[at].plus(qty);
      } else {
        _cart.add(item);
      }
      _selected = null;
      _qty = 1;
    });
    if (res.pay) _toPayment();
  }

  void _toPayment() {
    final order = TicketOrder.cart(event: widget.event, items: List.of(_cart));
    // A rink ticket needs the buyer's phone (LED board, SMS) before payment.
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => RinkPhoneScreen(order: order)));
  }

  @override
  Widget build(BuildContext context) {
    final event = widget.event;
    final s = S.of(context);
    final lang = context.lang;
    return KioskScaffold(
      showBack: true,
      child: Column(
        children: [
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(56, 28, 56, 24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Hero banner
                  Container(
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(22),
                      boxShadow: AppDeco.artGlow(event.tint),
                    ),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(22),
                      child: EventBanner(event: event),
                    ),
                  ),
                  const SizedBox(height: 28),
                  Text(event.subtitle(lang).toUpperCase(), style: KioskText.label),
                  const SizedBox(height: 12),
                  Text(event.title, style: KioskText.display),
                  const SizedBox(height: 24),
                  if (event.isRink) ...[
                    _infoRow(Icons.timer_outlined,
                        _package != null ? s.packageName(_package!) : s.rinkHoursRange),
                    const SizedBox(height: 14),
                    _infoRow(Icons.play_circle_outline_rounded,
                        _package != null ? s.packageStarts : s.rinkStartsAtPurchase),
                    const SizedBox(height: 14),
                    _infoRow(Icons.info_outline_rounded, s.rinkOvertimeNote),
                  ] else ...[
                    _infoRow(Icons.calendar_today_rounded, s.eventDate(event.startsAt)),
                    const SizedBox(height: 14),
                    _infoRow(Icons.place_outlined, event.venue),
                  ],
                  const SizedBox(height: 22),
                  Text(event.description(lang), style: KioskText.body),
                  const SizedBox(height: 40),
                  if (event.rinkPackage != null) ...[
                    Text(s.chooseRinkKind, style: KioskText.h1),
                    const SizedBox(height: 22),
                    _kindPicker(event.rinkPackage!),
                    const SizedBox(height: 40),
                  ],
                  // Zones
                  Text(event.isRink ? s.chooseSize : s.chooseZone, style: KioskText.h1),
                  const SizedBox(height: 8),
                  Text(event.isRink ? s.sizesHint : s.zonesHint,
                      style: KioskText.body.copyWith(fontSize: 17)),
                  const SizedBox(height: 22),
                  ...event.zones.map((z) => Padding(
                        padding: const EdgeInsets.only(bottom: 14),
                        child: ZoneTile(
                          zone: z,
                          title: event.isRink ? s.sizeLabel(z.nameMn) : null,
                          priceSuffix: event.isRink ? (_package != null ? s.perPerson : s.pricePer(event.rinkDurationMinutes ?? 60)) : null,
                          price: _package?.price,
                          selected: _selected?.id == z.id,
                          onTap: () {
                            // Every pair of this size is already in the cart.
                            if (_isRink && _left(z) <= 0) return;
                            setState(() {
                              _selected = z;
                              _qty = 1;
                            });
                          },
                        ),
                      )),
                ],
              ),
            ),
          ),
          _checkoutBar(),
        ],
      ),
    );
  }

  /// Rink: plain skating by the hour, or the sled + skating package.
  Widget _kindPicker(RinkPackage p) {
    final s = S.of(context);
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            child: _kindCard(
              icon: Icons.ice_skating_rounded,
              title: s.skatesOnly,
              detail: s.rinkHoursRange,
              on: !_wantPackage,
              onTap: () => setState(() => _wantPackage = false),
            ),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: _kindCard(
              icon: Icons.sledding_rounded,
              title: s.packageName(p),
              detail: '${formatMnt(p.price)} ${s.perPerson}',
              on: _wantPackage,
              onTap: () => setState(() => _wantPackage = true),
            ),
          ),
        ],
      ),
    );
  }

  Widget _kindCard({
    required IconData icon,
    required String title,
    required String detail,
    required bool on,
    required VoidCallback onTap,
  }) {
    return Material(
      color: on ? AppColors.magenta : AppColors.bg2,
      borderRadius: BorderRadius.circular(18),
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.fromLTRB(24, 24, 24, 24),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: on ? AppColors.magenta : AppColors.strokeHi, width: 1.4),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, size: 40, color: on ? AppColors.onAccent : AppColors.inkSoft),
              const SizedBox(height: 16),
              Text(title, style: KioskText.h2.copyWith(color: on ? AppColors.onAccent : AppColors.text)),
              const SizedBox(height: 8),
              Text(detail,
                  style: KioskText.title.copyWith(
                      fontWeight: FontWeight.w500, color: on ? AppColors.onAccent : AppColors.textSoft)),
            ],
          ),
        ),
      ),
    );
  }

  Widget _infoRow(IconData icon, String text) {
    return Row(
      children: [
        Icon(icon, color: AppColors.inkSoft, size: 22),
        const SizedBox(width: 14),
        Expanded(child: Text(text, style: KioskText.title.copyWith(fontWeight: FontWeight.w500))),
      ],
    );
  }

  /// Rink: what is in the cart, each line removable.
  Widget _cartList() {
    final s = S.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('${s.cart} · ${s.cartCount(_cartCount)}', style: KioskText.label.copyWith(fontSize: 11)),
        const SizedBox(height: 10),
        ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 220),
          child: SingleChildScrollView(
            child: Column(
              children: [
                for (var n = 0; n < _cart.length; n++)
                  Container(
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.fromLTRB(18, 6, 6, 6),
                    decoration: BoxDecoration(
                      color: AppColors.bg1,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: AppColors.stroke),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(s.rinkItemLabel(_cart[n]),
                              style: KioskText.title.copyWith(fontWeight: FontWeight.w600)),
                        ),
                        Text(formatMnt(_cart[n].total), style: KioskText.title),
                        IconButton(
                          iconSize: 30,
                          padding: const EdgeInsets.all(12),
                          color: AppColors.textSoft,
                          icon: const Icon(Icons.close_rounded),
                          onPressed: () => setState(() => _cart.removeAt(n)),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
      ],
    );
  }

  Widget _checkoutBar() {
    final s = S.of(context);
    final hasZone = _selected != null;
    final canGo = hasZone || (_isRink && _cart.isNotEmpty);
    return Container(
      decoration: const BoxDecoration(
        color: AppColors.paper,
        border: Border(top: BorderSide(color: AppColors.line)),
      ),
      padding: const EdgeInsets.fromLTRB(56, 24, 56, 32),
      child: Column(
        children: [
          if (_isRink && _cart.isNotEmpty) _cartList(),
          Row(
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(s.quantity, style: KioskText.label.copyWith(fontSize: 11)),
                  const SizedBox(height: 10),
                  QuantitySelector(
                    value: _qty,
                    max: _maxQty < 1 ? 1 : _maxQty,
                    onChanged: (v) => setState(() => _qty = v),
                  ),
                ],
              ),
              const Spacer(),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(s.total, style: KioskText.label.copyWith(fontSize: 11)),
                  const SizedBox(height: 6),
                  Text((_isRink ? _cart.isNotEmpty : hasZone) ? formatMnt(_total) : '—',
                      style: KioskText.display.copyWith(fontSize: 40)),
                ],
              ),
            ],
          ),
          const SizedBox(height: 24),
          PrimaryButton(
            label: s.continueToPayment,
            icon: Icons.arrow_forward_rounded,
            expand: true,
            onPressed: canGo ? _continue : null,
          ),
        ],
      ),
    );
  }
}

/// Rink: pick the hours for the chosen size, then put it in the cart or pay.
/// A package has fixed hours, so it shows how the ticket is used instead.
class _HoursDialog extends StatefulWidget {
  final Zone zone;
  final int? setMinutes;
  final RinkPackage? package;
  final int qty;
  final int cartCount;
  final int cartTotal;
  const _HoursDialog({
    required this.zone,
    required this.setMinutes,
    required this.package,
    required this.qty,
    required this.cartCount,
    required this.cartTotal,
  });

  @override
  State<_HoursDialog> createState() => _HoursDialogState();
}

class _HoursDialogState extends State<_HoursDialog> {
  late int _hours = widget.package?.skateHours ?? rinkDefaultHours;

  int _price(int h) => rinkHoursPrice(widget.zone.price, h, widget.setMinutes) * widget.qty;

  void _done(bool pay) => Navigator.of(context).pop((hours: _hours, pay: pay));

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final package = widget.package;
    final item = OrderItem(
        zone: widget.zone, qty: widget.qty, hours: _hours, setMinutes: widget.setMinutes, package: package);
    return Dialog(
      backgroundColor: AppColors.bg1,
      insetPadding: const EdgeInsets.symmetric(horizontal: 56, vertical: 40),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(28),
        side: const BorderSide(color: AppColors.stroke),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 820),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(40, 28, 40, 36),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                      child: Text(package != null ? s.packageName(package) : s.chooseHours, style: KioskText.h1)),
                  IconButton(
                    iconSize: 34,
                    color: AppColors.textSoft,
                    icon: const Icon(Icons.close_rounded),
                    onPressed: () => Navigator.of(context).pop(),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                '${s.sizeLabel(widget.zone.nameMn)}${widget.qty > 1 ? ' × ${widget.qty}' : ''}  ·  '
                '${package != null ? '${formatMnt(package.price)} ${s.perPerson}' : '${formatMnt(widget.zone.price)} ${s.pricePer(widget.setMinutes ?? 60)}'}',
                style: KioskText.body.copyWith(fontSize: 18),
              ),
              const SizedBox(height: 26),
              if (package != null)
                for (final (n, step) in s.packageSteps(package).indexed) _step(n + 1, step)
              else
                Wrap(
                  spacing: 14,
                  runSpacing: 14,
                  children: [
                    for (var h = rinkMinHours; h <= rinkMaxHours; h++) _hourChip(s, h),
                  ],
                ),
              const SizedBox(height: 28),
              const Divider(height: 1),
              const SizedBox(height: 20),
              Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Expanded(
                    child: Text(s.rinkItemLabel(item),
                        style: KioskText.title.copyWith(fontWeight: FontWeight.w600)),
                  ),
                  Text(formatMnt(item.total), style: KioskText.display.copyWith(fontSize: 38)),
                ],
              ),
              if (widget.cartCount > 0) ...[
                const SizedBox(height: 10),
                Text(
                  '${s.cart}: ${s.cartCount(widget.cartCount)} · ${formatMnt(widget.cartTotal)}  →  '
                  '${s.totalPlain}: ${formatMnt(widget.cartTotal + item.total)}',
                  style: KioskText.body.copyWith(fontSize: 17, color: AppColors.textSoft),
                ),
              ],
              const SizedBox(height: 28),
              // Stacked, full width: the two choices read as one or the other.
              PrimaryButton(
                label: s.continueToPayment,
                icon: Icons.arrow_forward_rounded,
                expand: true,
                onPressed: () => _done(true),
              ),
              const SizedBox(height: 14),
              SizedBox(
                width: double.infinity,
                height: 74,
                child: OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: AppColors.magenta,
                    side: const BorderSide(color: AppColors.magenta, width: 2),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                    textStyle: const TextStyle(fontFamily: 'Manrope', fontSize: 21, fontWeight: FontWeight.w700),
                  ),
                  icon: const Icon(Icons.add_shopping_cart_rounded, size: 26),
                  label: Text(s.addToCart),
                  onPressed: () => _done(false),
                ),
              ),
              const SizedBox(height: 14),
              Text(s.addToCartHint, style: KioskText.body.copyWith(fontSize: 16, color: AppColors.textSoft)),
            ],
          ),
        ),
      ),
    );
  }

  Widget _step(int n, String text) => Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 38,
              child: Text('$n.', style: KioskText.title.copyWith(color: AppColors.accent)),
            ),
            Expanded(child: Text(text, style: KioskText.title.copyWith(fontWeight: FontWeight.w500))),
          ],
        ),
      );

  Widget _hourChip(S s, int h) {
    final on = h == _hours;
    return Material(
      color: on ? AppColors.magenta : AppColors.bg2,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => setState(() => _hours = h),
        child: Container(
          width: 170,
          padding: const EdgeInsets.symmetric(vertical: 18),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: on ? AppColors.magenta : AppColors.strokeHi, width: 1.4),
          ),
          child: Column(
            children: [
              Text(s.hoursLabel(h),
                  style: KioskText.h2.copyWith(color: on ? AppColors.onAccent : AppColors.text)),
              const SizedBox(height: 4),
              Text(formatMnt(_price(h)),
                  style: KioskText.body.copyWith(
                      fontSize: 17, color: on ? AppColors.onAccent : AppColors.textSoft)),
            ],
          ),
        ),
      ),
    );
  }
}
