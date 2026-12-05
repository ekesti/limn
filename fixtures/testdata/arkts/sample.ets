// HarmonyOS ArkTS component
@Entry
@Component
struct CounterPage {
  @State count: number = 0;
  @Prop title: string = "Clicks";

  build() {
    Column({ space: 12 }) {
      Text(`${this.title}: ${this.count}`)
        .fontSize(20)
      Button("Increment")
        .onClick(() => {
          this.count += 1;
        })
    }
  }
}
