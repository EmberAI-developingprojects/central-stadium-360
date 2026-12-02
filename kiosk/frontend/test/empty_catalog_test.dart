import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:stadium_kiosk/data/events_scope.dart';
import 'package:stadium_kiosk/data/mock_events.dart';
import 'package:stadium_kiosk/l10n/app_lang.dart';
import 'package:stadium_kiosk/l10n/strings.dart';
import 'package:stadium_kiosk/models/event.dart';
import 'package:stadium_kiosk/screens/events_screen.dart';
import 'package:stadium_kiosk/widgets/upcoming_banner.dart';

Widget _app(List<Event> events, Widget child, {CatalogSource source = CatalogSource.live}) =>
    AppLang(child: EventsData(events: events, source: source, child: MaterialApp(home: child)));

Widget _banner(List<Event> events) =>
    Scaffold(body: UpcomingBanner(events: events, onOpen: (_) {}));

void main() {
  final title = S(Lang.mn).comingSoonTitle;

  void portrait(WidgetTester t) {
    t.view.physicalSize = const Size(1080, 1920);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
  }

  testWidgets('banner says events are coming when nothing is on sale', (t) async {
    portrait(t);
    await t.pumpWidget(_app(const [], _banner(const [])));
    expect(find.text(title), findsOneWidget);
  });

  testWidgets('banner stays plain until the catalog has loaded', (t) async {
    portrait(t);
    await t.pumpWidget(_app(const [], _banner(const []), source: CatalogSource.loading));
    expect(find.text(title), findsNothing);
  });

  testWidgets('banner follows the catalog filling and emptying', (t) async {
    portrait(t);
    final many = kMockEvents.take(3).toList();
    await t.pumpWidget(_app(const [], _banner(const [])));
    await t.pumpWidget(_app(many, _banner(many)));
    expect(find.text(title), findsNothing);
    await t.pump(const Duration(seconds: 6));
    await t.pump(const Duration(seconds: 1));
    await t.pumpWidget(_app(many.sublist(0, 1), _banner(many.sublist(0, 1))));
    expect(find.text(many.first.title), findsOneWidget);
    await t.pumpWidget(_app(const [], _banner(const [])));
    expect(find.text(title), findsOneWidget);
    await t.pump(const Duration(seconds: 6));
    expect(t.takeException(), isNull);
  });

  testWidgets('event list says events are coming when empty', (t) async {
    portrait(t);
    await t.pumpWidget(_app(const [], const EventsScreen()));
    await t.pump(const Duration(seconds: 1));
    expect(find.text(title), findsOneWidget);
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox());
  });
}
