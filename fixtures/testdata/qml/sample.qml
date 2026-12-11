pragma ComponentBehavior: Bound

import QtQuick 2.15
import QtQuick.Controls 2.15

// Interactive counter card in QML
/* Multi-line comment */
Rectangle {
    id: root
    width: 320
    height: 180
    color: "#1e1e2e"
    radius: 8

    readonly property int step: 1
    required property string title
    property int count: 0
    property list<Item> items
    property alias labelText: label.text

    signal incremented(int newValue)

    enum Theme {
        Light,
        Dark
    }

    function resetCount(value: int): void {
        const prev = root.count;
        let next = value ?? 0;
        root.count = next;
        console.log(`Changed ${prev} -> ${next}`);
    }

    Text {
        id: label
        anchors.centerIn: parent
        text: root.title + ": " + root.count
        color: "#cdd6f4"
    }

    MouseArea {
        anchors.fill: parent
        onClicked: {
            root.count += root.step;
            root.incremented(root.count);
        }
    }
}
