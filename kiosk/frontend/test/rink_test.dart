import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:stadium_kiosk/l10n/app_lang.dart';
import 'package:stadium_kiosk/l10n/strings.dart';
import 'package:stadium_kiosk/models/event.dart';
import 'package:stadium_kiosk/models/payment.dart';
import 'package:stadium_kiosk/screens/confirmation_screen.dart';
import 'package:stadium_kiosk/models/ticket_order.dart';
import 'package:stadium_kiosk/screens/event_detail_screen.dart';
import 'package:stadium_kiosk/screens/rink_phone_screen.dart';

Map<String, dynamic> _json({String? kind, int? duration}) => {
      'id': 'e1',
      'title': 'Мөсөн гулгуур',
      'description': null,
      'status': 'upcoming',
      'start_time': '2026-11-26T02:00:00Z',
      'image': null,
      'thumbnail_url': null,
      if (kind != null) 'kind': kind,
      if (duration != null) 'rink_duration_minutes': duration,
      'zones': [
        {
          'id': 'z38',
          'name_mn': '38',
          'name_en': 'Size 38',
          'price': 15000,
          'capacity': 6,
          'sold': 2,
          'sort_order': 0,
        },
      ],
    };

void main() {
  group('Event.fromJson', () {
    test('reads a rink and its duration', () {
      final e = Event.fromJson(_json(kind: 'rink', duration: 120));
      expect(e.isRink, isTrue);
      expect(e.rinkDurationMinutes, 120);
      expect(e.zones.single.nameMn, '38');
    });

    test('defaults to a normal event for older payloads', () {
      final e = Event.fromJson(_json());
      expect(e.isRink, isFalse);
      expect(e.kind, 'event');
      expect(e.rinkDurationMinutes, isNull);
    });

    test('starts from one hour at the rink, from the zone price at an event', () {
      expect(Event.fromJson(_json(kind: 'rink', duration: 120)).lowestPrice, 7500);
      expect(Event.fromJson(_json()).lowestPrice, 15000);
    });
  });

  group('rink phone', () {
    test('accepts only 8-digit Mongolian mobiles', () {
      for (final ok in ['99112234', '88112233', '66112233', '70112233']) {
        expect(RinkPhoneScreen.isValid(ok), isTrue, reason: ok);
      }
      for (final bad in ['', '9911223', '991122345', '59112234', '9911 223', 'abcdefgh']) {
        expect(RinkPhoneScreen.isValid(bad), isFalse, reason: bad);
      }
    });

    test('travels on the order through copyWith', () {
      final e = Event.fromJson(_json(kind: 'rink', duration: 90));
      final o = TicketOrder(event: e, zone: e.zones.single, quantity: 2);
      expect(o.buyerPhone, isNull);
      final withPhone = o.copyWith(buyerPhone: '99112234');
      expect(withPhone.buyerPhone, '99112234');
      expect(withPhone.quantity, 2);
      expect(withPhone.copyWith(quantity: 3).buyerPhone, '99112234');
    });
  });

  group('cart', () {
    test('prices each line by the hour and keeps the lines through copyWith', () {
      final e = Event.fromJson(_json(kind: 'rink', duration: 120));
      final z = e.zones.single;
      final o = TicketOrder.cart(event: e, items: [
        OrderItem(zone: z, qty: 1, hours: 2, setMinutes: 120),
        OrderItem(zone: z, qty: 2, hours: 3, setMinutes: 120),
      ]);
      expect(o.quantity, 3);
      // 15,000₮ buys the 120-minute set time: 2 h 15,000₮, 3 h 22,500₮.
      expect(o.total, 15000 + 2 * 22500);
      expect(rinkHoursPrice(10000, 1, 120), 5000);
      expect(rinkHoursPrice(10000, 3, 120), 15000);
      expect(rinkHoursPrice(10000, 2, 90), 13333);
      final p = o.copyWith(buyerPhone: '99112234');
      expect(p.items.map((i) => i.hours), [2, 3]);
      expect(p.total, o.total);
      expect(S(Lang.mn).rinkItemLabel(o.items[1]), 'Размер 38 · 3 цаг × 2');
      // An event order is the one line at the zone's price.
      final m = TicketOrder(event: Event.fromJson(_json()), zone: z, quantity: 2);
      expect(m.items.single.hours, isNull);
      expect(m.total, 30000);
    });
  });

  testWidgets('size → hours pop-up → cart, then pay for the whole cart', (tester) async {
    tester.view.physicalSize = const Size(1080, 1920);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final e = Event.fromJson(_json(kind: 'rink', duration: 120));
    await tester.pumpWidget(MaterialApp(home: AppLang(child: EventDetailScreen(event: e))));
    await tester.pump();

    Future<void> pickSizeAndOpen() async {
      await tester.tap(find.text('Размер 38'));
      await tester.pump();
      await tester.tap(find.text('Төлбөр рүү шилжих'));
      await tester.pumpAndSettle();
      expect(find.text('Хэдэн цаг гулгах вэ?'), findsOneWidget);
    }

    await pickSizeAndOpen();
    await tester.tap(find.text('3 цаг'));
    await tester.pump();
    expect(find.text('22,500₮'), findsWidgets);
    await tester.tap(find.text('Сагслах'));
    await tester.pumpAndSettle();
    expect(find.text('Хэдэн цаг гулгах вэ?'), findsNothing);
    expect(find.text('Размер 38 · 3 цаг'), findsOneWidget);

    await pickSizeAndOpen();
    await tester.tap(find.text('1 цаг'));
    await tester.pump();
    expect(find.text('7,500₮'), findsWidgets);
    await tester.tap(find.text('Сагслах'));
    await tester.pumpAndSettle();
    expect(find.text('Размер 38 · 1 цаг'), findsOneWidget);

    await pickSizeAndOpen();
    await tester.tap(find.text('Төлбөр рүү шилжих').last);
    await tester.pumpAndSettle();
    final phone = tester.widget<RinkPhoneScreen>(find.byType(RinkPhoneScreen));
    expect(phone.order.items.map((i) => (i.qty, i.hours)), [(1, 3), (1, 1), (1, 2)]);
    expect(phone.order.total, 22500 + 7500 + 15000);
  });

  group('strings', () {
    test('a rink shows the hours on sale where an event shows its date', () {
      final mn = S(Lang.mn);
      final en = S(Lang.en);
      final rink = Event.fromJson(_json(kind: 'rink', duration: 120));
      expect(mn.eventWhen(rink), '1–8 цаг, цагаа сонгоно');
      expect(en.eventWhen(rink), '1–8 h, you choose');
      expect(mn.rinkDuration(90), '90 минут гулгана');
      expect(mn.sizeLabel('38'), 'Размер 38');
      final match = Event.fromJson(_json());
      expect(mn.eventWhen(match), mn.eventDate(match.startsAt));
    });
  });

  testWidgets('phone keypad enables payment only for a valid number', (tester) async {
    tester.view.physicalSize = const Size(1080, 1920);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final e = Event.fromJson(_json(kind: 'rink', duration: 120));
    await tester.pumpWidget(MaterialApp(
      home: AppLang(
        child: RinkPhoneScreen(order: TicketOrder(event: e, zone: e.zones.single, quantity: 1)),
      ),
    ));
    Future<void> tap(String k) async {
      await tester.tap(find.text(k).last);
      await tester.pump();
    }

    for (final d in '5911223'.split('')) {
      await tap(d);
    }
    await tap('4');
    expect(find.text(S(Lang.mn).phoneInvalid), findsOneWidget);

    await tap('C');
    for (final d in '99112234'.split('')) {
      await tap(d);
    }
    expect(find.text('9911 2234'), findsOneWidget);
    expect(find.text(S(Lang.mn).phoneInvalid), findsNothing);
    await tap('⌫');
    expect(find.text('9911 223•'), findsOneWidget);
  });

  group('day number', () {
    test('a paid ticket carries its number; a match ticket has none', () {
      final t = KioskTicket.fromJson({'code': 'NS-1', 'zone_name_mn': '38', 'zone_name_en': 'Size 38', 'number': '007'});
      expect(t.number, '007');
      expect(KioskTicket.fromJson({'code': 'NS-2', 'zone_name_mn': 'VIP', 'zone_name_en': 'VIP'}).number, isNull);
      expect(KioskTicket.fromJson({'code': 'NS-3', 'zone_name_mn': '38', 'zone_name_en': '', 'number': null}).number, isNull);
    });

    test('the end time reads in Ulaanbaatar time; none when missing or bad', () {
      KioskTicket tk(Object? endsAt) =>
          KioskTicket.fromJson({'code': 'NS-1', 'zone_name_mn': '38', 'zone_name_en': '', 'ends_at': endsAt});
      expect(tk('2026-12-07T04:05:00.000Z').endsAtClock, '12:05');
      expect(tk('2026-12-07T16:30:00Z').endsAtClock, '00:30');
      expect(tk(null).endsAtClock, isNull);
      expect(tk('nope').endsAtClock, isNull);
    });
  });

  testWidgets('the rink confirmation shows the day number big, and no phone', (tester) async {
    tester.view.physicalSize = const Size(1080, 1920);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final e = Event.fromJson(_json(kind: 'rink', duration: 120));
    final order = TicketOrder(event: e, zone: e.zones.single, quantity: 1).copyWith(buyerPhone: '99112234');
    final result = KioskOrderStatus.fromJson({
      'order_id': 'o1',
      'reference': 'R1',
      'status': 'paid',
      'total': 15000,
      'tickets': [
        {'code': 'NS-ABC', 'zone_name_mn': '38', 'zone_name_en': 'Size 38', 'number': '042', 'ends_at': '2026-12-07T06:40:00Z'},
      ],
    });
    await tester.pumpWidget(MaterialApp(home: AppLang(child: ConfirmationScreen(order: order, result: result))));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('042'), findsOneWidget);
    expect(find.text(S(Lang.mn).rinkNumberLabel), findsOneWidget);
    expect(find.text('14:40-д дуусна'), findsOneWidget);
    expect(find.textContaining('99112234'), findsNothing);
    expect(find.textContaining('9911'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
}
